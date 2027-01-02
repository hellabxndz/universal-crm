import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "@/db";
import { createCustomer } from "@/lib/customers/service";
import { addFollowUp, listFollowUps } from "@/lib/customers/timeline";
import { plusDays, todayIn } from "@/lib/format";
import { setModule } from "@/lib/modules/config";
import { handOver, openWork } from "@/lib/people/handover";
import { askTimeOff, awayBetween, cancelTimeOff, decideTimeOff, getPerson, saveProfile, saveWeek, teamTimeOff, timeOffOf } from "@/lib/people/hours";
import { performance } from "@/lib/people/performance";
import { addTask, deleteTask, listTasks, setTaskDone, tasksDue, updateTask } from "@/lib/people/tasks";
import { createLead, getLead, winLead } from "@/lib/sales/leads";
import { completeJob, createJob, saveTime } from "@/lib/work/jobs";
import { bookAppointment, listSchedule } from "@/lib/work/schedule";
import { listActivity } from "@/lib/workspace/audit";
import { deactivate, listTeam } from "@/lib/workspace/team";
import { addMember, dbError, makeWorkspace, owner, type Person } from "./support/fixtures";

let w: Awaited<ReturnType<typeof makeWorkspace>>, rival: typeof w;
let manager: Person, sales: Person, desk: Person, tech: Person, tech2: Person;
const today = todayIn("America/New_York");
// A Monday far enough ahead that nothing else in these tests is near it.
const monday = (() => { let d = plusDays(today, 60); while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = plusDays(d, 1); return d; })();
const V = { title: "Measure", notes: "", date: monday, time: "09:00", minutes: 60, people: [] as string[] };
const J = { title: "Fix step", addressId: "", scope: "", instructions: "", customerInstructions: "", estimatedHours: "" };
const T = { title: "Order paint", details: "", dueOn: "", assignedTo: "" };
const raw = (p: Person, q: string) => withTenant(p, (tx) => tx.execute(sql.raw(q)));
const customer = async (name: string) => ((await createCustomer(desk, { kind: "person", name, email: "", phone: "", tags: "" }, true)) as { id: string }).id;
const lead = (by: Person, name: string, assignedTo: string) => createLead(by, { name, email: "", phone: "", address: "", summary: "", value: "500", source: "phone_call", details: "", referredById: "", customerId: "", assignedTo });

beforeAll(async () => {
  [w, rival] = [await makeWorkspace("Crew"), await makeWorkspace("Rival")];
  manager = await addMember(w.owner, "manager");
  sales = await addMember(w.owner, "sales");
  desk = await addMember(w.owner, "receptionist");
  tech = await addMember(w.owner, "technician");
  tech2 = await addMember(w.owner, "technician");
});

describe("hours and details", () => {
  it("are set by managers and read by the person", async () => {
    await saveProfile(manager, tech.userId, { title: "Lead painter", phone: "212 555 0100", startedOn: "2024-05-01", takesBookings: false });
    await saveWeek(manager, tech.userId, [{ weekday: 1, starts: "08:00", ends: "16:00" }, { weekday: 3, starts: "10:00", ends: "14:00" }]);
    expect(await getPerson(tech, tech.userId)).toMatchObject({ profile: { title: "Lead painter" }, week: [{ weekday: 1, starts: "08:00:00" }, { weekday: 3 }] });
    for (const p of [sales, desk, tech]) {
      await expect(saveWeek(p, p.userId, [])).rejects.toThrow("permission");
      await expect(saveProfile(p, p.userId, { title: "Boss", phone: "", startedOn: "", takesBookings: true })).rejects.toThrow("permission");
    }
    await expect(getPerson(sales, tech.userId)).rejects.toThrow("permission");
    await expect(saveWeek(manager, tech.userId, [{ weekday: 1, starts: "16:00", ends: "08:00" }])).rejects.toThrow("Monday has to finish after it starts");
    await expect(saveWeek(rival.owner, tech.userId, [])).rejects.toThrow("isn't on your team");
    expect(await getPerson(rival.owner, tech.userId)).toBeNull();
  });

  it("stay private in the database too", async () => {
    expect(await raw(tech2, "select * from work_hours")).toHaveLength(0);
    expect(await raw(sales, "select * from staff_profiles")).toHaveLength(0);
    expect(await dbError(raw(tech, `insert into work_hours (tenant_id, user_id, weekday, starts, ends) values ('${w.tenantId}', '${tech.userId}', 5, '09:00', '10:00')`))).toMatch(/row-level security/);
    expect(await raw(tech, `update staff_profiles set takes_bookings = true returning id`)).toHaveLength(0);
  });
});

describe("time off", () => {
  it("is asked for, decided by someone else, and shows only who is away", async () => {
    const { id, settled } = await askTimeOff(tech, tech.userId, { startsOn: monday, endsOn: plusDays(monday, 1), note: "Surgery" });
    expect(settled).toBe(false);
    expect(await awayBetween(desk, monday, monday)).toEqual([]);
    await expect(askTimeOff(tech, tech.userId, { startsOn: plusDays(monday, 1), endsOn: plusDays(monday, 3), note: "" })).rejects.toThrow("already asked for");
    await expect(askTimeOff(tech, tech.userId, { startsOn: plusDays(today, -3), endsOn: plusDays(today, -1), note: "" })).rejects.toThrow("have passed");
    await expect(askTimeOff(tech, tech.userId, { startsOn: monday, endsOn: plusDays(monday, -1), note: "" })).rejects.toThrow("before the first");
    for (const p of [tech, tech2, desk, sales]) await expect(decideTimeOff(p, id, true, "")).rejects.toThrow("permission");
    await expect(decideTimeOff(rival.owner, id, true, "")).rejects.toThrow("doesn't exist");
    expect((await teamTimeOff(manager)).waiting).toMatchObject([{ id, name: "The technician", note: "Surgery", visits: 0 }]);
    await decideTimeOff(manager, id, true, "Get well");
    expect(await timeOffOf(tech, tech.userId)).toMatchObject([{ status: "approved", decisionNote: "Get well" }]);
    expect(await awayBetween(desk, monday, monday)).toEqual([{ name: "The technician", starts_on: monday, ends_on: plusDays(monday, 1) }]);
    expect(await awayBetween(tech2, monday, monday)).toEqual([]);
    expect(await raw(desk, "select note from time_off")).toHaveLength(0);
    await expect(decideTimeOff(manager, id, false, "")).rejects.toThrow("already approved");
  });

  it("can't be granted to oneself, even by going around the app", async () => {
    const { id } = await askTimeOff(manager, manager.userId, { startsOn: plusDays(monday, 40), endsOn: plusDays(monday, 41), note: "" });
    await expect(decideTimeOff(manager, id, true, "")).rejects.toThrow("Someone else has to decide");
    expect(await dbError(raw(manager, `update time_off set status = 'approved', decided_by = '${manager.userId}', decided_at = now() where id = '${id}'`))).toMatch(/Someone else has to decide/);
    expect(await dbError(raw(tech, `insert into time_off (tenant_id, user_id, starts_on, ends_on, status, decided_by, decided_at) values ('${w.tenantId}', '${tech.userId}', '2030-01-01', '2030-01-02', 'approved', '${tech.userId}', now())`))).toMatch(/row-level security/);
    expect(await dbError(raw(tech, `insert into time_off (tenant_id, user_id, starts_on, ends_on) values ('${w.tenantId}', '${tech2.userId}', '2030-01-01', '2030-01-02')`))).toMatch(/row-level security/);
    expect(await dbError(raw(tech, `update time_off set ends_on = ends_on + 20 where user_id = '${tech.userId}'`))).toMatch(/not rewritten/);
    await cancelTimeOff(manager, id);
    expect((await askTimeOff(w.owner, w.owner.userId, { startsOn: plusDays(monday, 40), endsOn: plusDays(monday, 40), note: "" })).settled).toBe(true);
  });

  it("and working hours warn before someone is booked", async () => {
    const t = { type: "customer" as const, id: await customer("Warned") };
    const warn = async (over: object) => { const r = await bookAppointment(desk, t, { ...V, people: [tech.userId], ...over }); return "conflicts" in r ? r.conflicts.map((c) => ("away" in c ? c.away : c.title)) : []; };
    expect((await warn({}))[0]).toMatch(/^off /);
    const next = plusDays(monday, 7);
    expect(await warn({ date: next, time: "15:30" })).toEqual(["works 8:00 AM to 4:00 PM that day"]);
    expect(await warn({ date: plusDays(next, 1) })).toEqual(["doesn't usually work that day"]);
    expect(await warn({ date: next, time: "15:00" })).toEqual([]);
    // Nobody set hours for this person, so there is nothing to compare with.
    expect(await bookAppointment(desk, t, { ...V, date: plusDays(next, 1), people: [tech2.userId] })).toHaveProperty("id");
    expect(await bookAppointment(desk, t, { ...V, people: [tech.userId] }, true)).toHaveProperty("id");
    expect((await teamTimeOff(manager)).away.find((a) => a.userId === tech.userId)).toMatchObject({ visits: 1 });
  });
});

describe("tasks", () => {
  it("are between the giver, the holder and managers", async () => {
    const id = await addTask(sales, { ...T, dueOn: today, assignedTo: tech.userId });
    expect(await tasksDue(tech, today)).toMatchObject([{ id, title: "Order paint" }]);
    expect(await listTasks(sales, "given")).toMatchObject([{ id, assignee: "The technician" }]);
    expect((await listTasks(manager, "everyone")).map((t) => t.id)).toContain(id);
    await expect(listTasks(tech, "everyone")).rejects.toThrow("permission");
    for (const p of [tech2, desk, rival.owner]) {
      await expect(setTaskDone(p, id, true)).rejects.toThrow("deleted or given");
      expect(await raw(p, `select * from tasks where id = '${id}'`)).toHaveLength(0);
    }
    await expect(updateTask(tech, id, { ...T, title: "Nothing", assignedTo: sales.userId })).rejects.toThrow("Only the person who gave this task");
    await expect(deleteTask(tech, id)).rejects.toThrow("Only the person who gave this task");
    expect(await dbError(raw(tech, `update tasks set title = 'Nothing' where id = '${id}'`))).toMatch(/can change it/);
    expect(await dbError(raw(manager, `update tasks set created_by = '${manager.userId}' where id = '${id}'`))).toMatch(/can change it/);
    await setTaskDone(tech, id, true);
    expect(await listTasks(tech, "done")).toMatchObject([{ id }]);
    await updateTask(manager, id, { ...T, title: "Order primer", assignedTo: tech2.userId });
    await expect(setTaskDone(tech, id, false)).rejects.toThrow("deleted or given");
    await deleteTask(sales, id);
    await expect(addTask(sales, { ...T, assignedTo: rival.owner.userId })).rejects.toThrow("can't be assigned");
  });
});

describe("handing work over", () => {
  it("moves what is open and leaves what is done", async () => {
    const leaving = await addMember(w.owner, "sales");
    const c = await customer("Handed");
    const open = await lead(leaving, "Open Lead", leaving.userId);
    const won = await lead(leaving, "Won Lead", leaving.userId);
    await winLead(leaving, won);
    await addFollowUp(leaving, { type: "customer", id: c }, { title: "Call back", dueOn: today, assignedTo: leaving.userId });
    await addTask(leaving, { ...T, assignedTo: leaving.userId });
    await bookAppointment(desk, { type: "customer", id: c }, { ...V, date: plusDays(monday, 14), people: [leaving.userId, sales.userId] }, true);
    await deactivate(w.owner, (await listTeam(w.owner)).find((m) => m.userId === leaving.userId)!.id);
    expect(await openWork(manager, leaving.userId)).toMatchObject({ leads: 1, followUps: 1, tasks: 1, visits: 1 });
    await expect(handOver(sales, leaving.userId, sales.userId)).rejects.toThrow("permission");
    await expect(handOver(manager, leaving.userId, tech.userId)).rejects.toThrow("can't open leads");
    await expect(handOver(manager, leaving.userId, leaving.userId)).rejects.toThrow("someone else");
    await expect(handOver(manager, sales.userId, leaving.userId)).rejects.toThrow("doesn't have access");
    await handOver(manager, leaving.userId, sales.userId);
    expect(await openWork(manager, leaving.userId)).toEqual({ leads: 0, followUps: 0, tasks: 0, visits: 0, forms: 0 });
    expect((await getLead(sales, open))!.lead.assignedTo).toBe(sales.userId);
    expect((await getLead(sales, won))!.lead.assignedTo).toBe(leaving.userId);
    expect((await listFollowUps(sales, { type: "customer", id: c }))[0]!.assignedTo).toBe(sales.userId);
    expect((await listSchedule(desk, plusDays(monday, 14), plusDays(monday, 14)))[0]!.people).toHaveLength(1);
    await expect(handOver(manager, leaving.userId, sales.userId)).rejects.toThrow("no open work");
    expect((await listActivity(w.owner, undefined, 5, manager.userId))[0]).toMatchObject({ action: "staff.handed_over" });
  });
});

describe("performance", () => {
  it("counts from the records, and each person sees only their own", async () => {
    const hand = await addMember(w.owner, "technician");
    const c = await customer("Counted");
    const job = await createJob(desk, c, J);
    await bookAppointment(desk, { type: "job", id: job }, { ...V, title: "", date: plusDays(today, -1), people: [hand.userId] }, true);
    await saveTime(manager, job, { date: plusDays(today, -1), from: "09:00", to: "11:30", userId: hand.userId });
    await completeJob(hand, job, { report: "Done", signerName: "", signature: "" });
    await addTask(manager, { ...T, dueOn: plusDays(today, -2), assignedTo: hand.userId });
    const [mine] = await performance(hand, plusDays(today, -29), today, hand.userId);
    expect(mine).toMatchObject({ jobsDone: 1, minutes: 150, visits: 1, won: 0, tasksDone: 0, tasksLate: 1 });
    expect((await performance(hand, plusDays(today, -60), plusDays(today, -30), hand.userId))[0]).toMatchObject({ jobsDone: 0, minutes: 0, visits: 0 });
    await expect(performance(hand, today, today)).rejects.toThrow("permission");
    await expect(performance(hand, today, today, tech.userId)).rejects.toThrow("permission");
    const team = await performance(manager, plusDays(today, -29), today);
    expect(team.find((p) => p.userId === hand.userId)).toEqual(mine);
    expect(team.find((p) => p.won)).toMatchObject({ won: 1, lost: 0, wonCents: 50_000, active: false });
    expect((await performance(rival.owner, plusDays(today, -29), today)).map((p) => p.userId)).toEqual([rival.owner.userId]);
  });
});

it("turns off as one, and booking stops checking hours", async () => {
  await setModule(rival.owner, "staff", false);
  await expect(listTasks(rival.owner, "mine")).rejects.toThrow();
  await expect(askTimeOff(rival.owner, rival.owner.userId, { startsOn: today, endsOn: today, note: "" })).rejects.toThrow();
  expect(await owner`select 1 from time_off where tenant_id = ${rival.tenantId}`).toHaveLength(0);
});
