import { sql } from "drizzle-orm";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { withTenant } from "@/db";
import { bookAppointment, cancelAppointment, listSchedule, moveAppointment, updateAppointment } from "@/lib/work/schedule";
import { addChecklist, cancelJob, checkStep, completeJob, createJob, deleteJob, getJob, listJobs, reopenJob, runningClock, saveTime, signOffJob, startWork, stopWork, updateJob, workedMinutes } from "@/lib/work/jobs";
import { deleteFile, fileLink, finishUpload, listJobFiles, startUpload } from "@/lib/customers/files";
import { mergeCustomers } from "@/lib/customers/duplicates";
import { createCustomer, deleteCustomer, getCustomer, listCustomers, savePart } from "@/lib/customers/service";
import { addEntry, deleteEntry, getTimeline } from "@/lib/customers/timeline";
import { loadConfig, saveChecklists, setModule } from "@/lib/modules/config";
import { plusDays, todayIn } from "@/lib/format";
import { createLead } from "@/lib/sales/leads";
import { listActivity } from "@/lib/workspace/audit";
import { fakeS3 } from "./support/fake-s3";
import { addMember, dbError, makeWorkspace, owner, type Person } from "./support/fixtures";

let w: Awaited<ReturnType<typeof makeWorkspace>>, rival: typeof w;
let manager: Person, sales: Person, desk: Person, tech: Person, tech2: Person;
const today = todayIn("America/New_York");
const J = { title: "Replace faucet", addressId: "", scope: "", instructions: "", customerInstructions: "", estimatedHours: "" };
const V = { title: "", notes: "", date: plusDays(today, 1), time: "09:00", minutes: 60, people: [] as string[] };
const customer = async (by: Person, name: string) => {
  const r = await createCustomer(by, { kind: "person", name, email: "", phone: "", tags: "" }, true);
  return "id" in r ? r.id : expect.unreachable();
};
/** A job, with a visit for these people on this day. */
let slot = 30;
const jobFor = async (people: Person[], over: Partial<typeof J> = {}) => {
  const c = await customer(desk, "Job Customer");
  const id = await createJob(desk, c, { ...J, ...over });
  const r = people.length ? await bookAppointment(desk, { type: "job", id }, { ...V, date: plusDays(today, slot++), people: people.map((p) => p.userId) }) : null;
  return { id, customer: c, visit: r && "id" in r ? r.id : "" };
};
const raw = (p: Person, q: string) => withTenant(p, (tx) => tx.execute(sql.raw(q)));

beforeAll(async () => {
  [w, rival] = [await makeWorkspace("Works"), await makeWorkspace("Rival")];
  manager = await addMember(w.owner, "manager");
  sales = await addMember(w.owner, "sales");
  desk = await addMember(w.owner, "receptionist");
  tech = await addMember(w.owner, "technician");
  tech2 = await addMember(w.owner, "technician");
});

describe("jobs", () => {
  it("go from created to signed off, and keep their history", async () => {
    await saveChecklists(w.owner, [{ name: "Plumbing", items: ["Shut off water", " ", "Test for leaks"] }], (await withTenant(w.owner, loadConfig)).version);
    const c = await customer(desk, "Dana Reyes");
    await savePart(desk, c, "address", { label: "Home", line1: "12 Quay St", line2: "", city: "Portsmouth", region: "NH", postalCode: "03801", accessNotes: "Gate 4411" });
    const address = (await getCustomer(desk, c))!.addresses[0]!.id;
    const id = await createJob(desk, c, { ...J, addressId: address, estimatedHours: "2.5" }, { checklist: "plumbing" });
    const job = (await getJob(desk, id))!;
    expect(job).toMatchObject({ job: { status: "open", estimatedMinutes: 150 }, address: { line1: "12 Quay St" }, steps: [{ label: "Shut off water" }, { label: "Test for leaks" }] });
    await bookAppointment(desk, { type: "job", id }, { ...V, date: plusDays(today, 20), people: [tech.userId] });
    await startWork(tech, id);
    expect((await getJob(desk, id))!.job.status).toBe("in_progress");
    expect(await runningClock(tech)).toMatchObject({ jobId: id });
    await checkStep(tech, job.steps[0]!.id, true);
    await expect(completeJob(tech, id, { report: "Done", signerName: "", signature: "" })).rejects.toThrow("1 checklist step isn't ticked");
    await expect(completeJob(tech, id, { report: "Done", signerName: "", signature: "M1 1 L5 5" }, true)).rejects.toThrow("name of the person who signed");
    await completeJob(tech, id, { report: "New faucet fitted.", signerName: "", signature: "" }, true);
    expect(await runningClock(tech)).toBeNull();
    expect((await getJob(desk, id))!.job).toMatchObject({ status: "completed", completedBy: tech.userId, signedAt: null });
    await expect(signOffJob(tech, id, { signerName: "Dana", signature: "<svg>" })).rejects.toThrow("sign again");
    await signOffJob(tech, id, { signerName: "Dana Reyes", signature: "M1 1 L5 5" });
    await expect(signOffJob(tech, id, { signerName: "Someone", signature: "" })).rejects.toThrow("already signed");
    await expect(updateJob(desk, id, J)).rejects.toThrow("Reopen it first");
    const kinds = (await getTimeline(desk, { type: "customer", id: c })).map((e) => e.kind);
    for (const k of ["job.created", "job.visit_booked", "job.started", "job.completed", "job.signed"]) expect(kinds).toContain(k);
    await reopenJob(desk, id);
    expect((await getJob(desk, id))!.job).toMatchObject({ status: "in_progress", signerName: null, signature: null, report: "New faucet fitted." });
  });

  it("get numbers of their own, without gaps or repeats when made at once", async () => {
    const c = await customer(desk, "Busy");
    const ids = await Promise.all(Array.from({ length: 6 }, () => createJob(desk, c, J)));
    const numbers = (await Promise.all(ids.map(async (id) => (await getJob(desk, id))!.job.number))).sort((a, b) => a - b);
    expect(numbers.at(-1)! - numbers[0]!).toBe(5);
    expect(new Set(numbers).size).toBe(6);
    const c2 = (await createCustomer(rival.owner, { kind: "person", name: "R", email: "", phone: "", tags: "" }, true)) as { id: string };
    expect((await getJob(rival.owner, await createJob(rival.owner, c2.id, J)))!.job.number).toBe(1001);
  });

  it("refuse an address or estimate from another customer", async () => {
    const [a, b] = [await customer(desk, "A"), await customer(desk, "B")];
    await savePart(desk, a, "address", { label: "", line1: "1 A St", line2: "", city: "", region: "", postalCode: "", accessNotes: "" });
    await expect(createJob(desk, b, { ...J, addressId: (await getCustomer(desk, a))!.addresses[0]!.id })).rejects.toThrow("isn't on this customer's record");
  });

  it("free the calendar when cancelled, and only managers delete them", async () => {
    const { id } = await jobFor([tech]);
    await startWork(tech, id);
    await cancelJob(desk, id, "Customer moved away");
    expect(await listSchedule(desk, today, plusDays(today, 200), tech.userId).then((v) => v.filter((x) => x.target.id === id))).toEqual([]);
    expect(await runningClock(tech)).toBeNull();
    await expect(startWork(desk, id)).rejects.toThrow("This job is cancelled");
    for (const p of [sales, desk, tech]) await expect(deleteJob(p, id)).rejects.toThrow("permission");
    await deleteJob(manager, id);
    expect(await getJob(desk, id)).toBeNull();
  });

  it("track time per person: one clock at a time, corrected by its owner or a manager", async () => {
    const [a, b] = [await jobFor([tech, tech2]), await jobFor([tech])];
    await startWork(tech, a.id);
    await expect(startWork(tech, b.id)).rejects.toThrow("still clocked in");
    await startWork(tech2, a.id);
    await expect(completeJob(tech, a.id, { report: "x", signerName: "", signature: "" })).rejects.toThrow("still clocked in on this job");
    await stopWork(tech, a.id);
    await stopWork(tech2, a.id);
    const yesterday = plusDays(today, -1);
    await saveTime(tech, a.id, { date: yesterday, from: "22:00", to: "01:30", userId: tech.userId });
    await expect(saveTime(tech, a.id, { date: yesterday, from: "09:00", to: "10:00", userId: tech2.userId })).rejects.toThrow("Only a manager");
    await expect(saveTime(tech, a.id, { date: plusDays(today, 1), from: "09:00", to: "10:00", userId: tech.userId })).rejects.toThrow("in the future");
    await saveTime(manager, a.id, { date: yesterday, from: "09:00", to: "10:00", userId: tech2.userId });
    const time = (await getJob(desk, a.id))!.time;
    expect(workedMinutes(time.filter((t) => t.userId === tech.userId))).toBe(210);
    // Starting twice at once leaves one running clock.
    await Promise.allSettled([startWork(tech, a.id), startWork(tech, b.id), startWork(tech, a.id)]);
    expect((await owner`select count(*)::int as n from job_time where user_id = ${tech.userId} and ended_at is null`)[0]!.n).toBe(1);
    await stopWork(tech, (await runningClock(tech))!.jobId);
  });
});

describe("the schedule", () => {
  it("warns about double booking and books over it only when told to", async () => {
    const { id } = await jobFor([]);
    const day = plusDays(today, 100);
    const t = { type: "job" as const, id };
    await bookAppointment(desk, t, { ...V, date: day, minutes: 120, people: [tech.userId] });
    const clash = await bookAppointment(desk, t, { ...V, date: day, time: "10:30", people: [tech.userId, tech2.userId] });
    expect(clash).toMatchObject({ conflicts: [{ person: "The technician", title: "Replace faucet" }] });
    expect(await listSchedule(desk, day, day)).toHaveLength(1);
    expect(await bookAppointment(desk, t, { ...V, date: day, time: "11:00", people: [tech.userId] })).toHaveProperty("id"); // back to back is fine
    expect(await bookAppointment(desk, t, { ...V, date: day, time: "10:30", people: [tech.userId] }, true)).toHaveProperty("id");
    expect(await listSchedule(desk, day, day)).toHaveLength(3);
    expect(await listSchedule(desk, day, day, "none")).toHaveLength(0);
  });

  it("keeps the clock time when a visit moves across a time change", async () => {
    const { id } = await jobFor([]);
    const r = (await bookAppointment(desk, { type: "job", id }, { ...V, date: "2027-03-12", people: [tech.userId] })) as { id: string };
    await moveAppointment(desk, r.id, { date: "2027-03-15" }); // the clocks went forward on the 14th
    expect((await listSchedule(desk, "2027-03-15", "2027-03-15"))[0]!.startsAt.toISOString()).toBe("2027-03-15T13:00:00.000Z");
    await moveAppointment(desk, r.id, { from: tech.userId, to: tech2.userId });
    expect((await listSchedule(desk, "2027-03-15", "2027-03-15"))[0]!.people.map((p) => p.id)).toEqual([tech2.userId]);
    await updateAppointment(desk, r.id, { ...V, date: "2027-03-16", time: "23:00", minutes: 120, people: [] });
    for (const d of ["2027-03-16", "2027-03-17"]) expect(await listSchedule(desk, d, d, "none")).toHaveLength(1); // past midnight shows on both
    await cancelAppointment(desk, r.id);
    await expect(cancelAppointment(desk, r.id)).rejects.toThrow("cancelled or moved");
  });

  it("holds appointments with customers and leads, but never sends a technician to a lead", async () => {
    const c = await customer(desk, "Meeting");
    await expect(bookAppointment(desk, { type: "customer", id: c }, V)).rejects.toThrow("what the appointment is for");
    await bookAppointment(desk, { type: "customer", id: c }, { ...V, title: "Measure", date: "2028-01-04", people: [tech.userId] });
    const lead = await createLead(sales, { name: "New Lead", email: "", phone: "", address: "", summary: "", details: "", value: "", source: "website", assignedTo: "", referredById: "", stage: "new", customerId: "" } as never);
    const leadId = typeof lead === "string" ? lead : (lead as { id: string }).id;
    await expect(bookAppointment(sales, { type: "lead", id: leadId }, { ...V, title: "Visit", people: [tech.userId] })).rejects.toThrow("can't be assigned");
    await bookAppointment(sales, { type: "lead", id: leadId }, { ...V, title: "Visit", date: "2028-01-04", people: [sales.userId] });
    expect((await listSchedule(sales, "2028-01-04", "2028-01-04")).map((v) => v.target.type).sort()).toEqual(["customer", "lead"]);
    expect((await listSchedule(tech, "2028-01-04", "2028-01-04")).map((v) => v.who)).toEqual(["Meeting"]);
  });
});

describe("technicians", () => {
  it("reach only the jobs, customers and notes of their own visits", async () => {
    const mine = await jobFor([tech]), other = await jobFor([tech2]);
    expect(await getJob(tech, mine.id)).toMatchObject({ customer: { name: "Job Customer" } });
    expect(await getJob(tech, other.id)).toBeNull();
    expect((await listJobs(tech, "active")).rows.map((r) => r.id)).not.toContain(other.id);
    expect((await listSchedule(tech, today, plusDays(today, 300), tech2.userId)).every((v) => v.people.some((p) => p.id === tech.userId))).toBe(true);
    await expect(startWork(tech, other.id)).rejects.toThrow("no longer assigned to you");
    await expect(listCustomers(tech, {})).rejects.toThrow("permission");
    await addEntry(tech, { type: "job", id: mine.id }, { kind: "note", direction: null, body: "Needs a part", on: today });
    await expect(addEntry(tech, { type: "job", id: other.id }, { kind: "note", direction: null, body: "x", on: today })).rejects.toThrow("doesn't exist");
    const note = (await getTimeline(tech, { type: "job", id: mine.id })).find((e) => e.body === "Needs a part")!;
    await deleteEntry(tech, note.id);
    // Taking them off the visit takes the job away from them at once.
    await updateAppointment(desk, mine.visit, { ...V, people: [] });
    expect(await getJob(tech, mine.id)).toBeNull();
  });

  it("are held to that by the database itself", async () => {
    const mine = await jobFor([tech]), other = await jobFor([tech2]);
    const rows = async (t: string, where = "true") => (await raw(tech, `select 1 from ${t} where ${where}`)).length;
    expect(await rows("jobs", `id = '${mine.id}'`)).toBe(1);
    expect(await rows("jobs", `id = '${other.id}'`)).toBe(0);
    expect(await rows("customers", `id = '${other.customer}'`)).toBe(0);
    for (const t of ["estimates", "estimate_lines", "invoices", "invoice_lines", "invoice_installments", "payments", "payment_accounts", "catalog_items", "counters", "leads"]) expect(await rows(t), t).toBe(0);
    expect(await dbError(raw(tech, `update jobs set title = 'Mine now' where id = '${mine.id}'`))).toContain("technician cannot change that");
    expect((await raw(tech, `update jobs set status = 'in_progress' where id = '${other.id}' returning 1`)).length).toBe(0);
    expect(await dbError(raw(tech, `insert into appointment_people (tenant_id, appointment_id, user_id) values ('${w.tenantId}', '${other.visit}', '${tech.userId}')`))).toContain("row-level security");
    expect(await dbError(raw(tech, `insert into job_time (tenant_id, job_id, user_id) values ('${w.tenantId}', '${other.id}', '${tech.userId}')`))).toContain("row-level security");
    expect(await dbError(raw(tech, `insert into job_time (tenant_id, job_id, user_id) values ('${w.tenantId}', '${mine.id}', '${tech2.userId}')`))).toContain("row-level security");
    expect(await dbError(raw(tech, `insert into work_events (tenant_id, job_id, kind, actor_user_id) values ('${w.tenantId}', '${other.id}', 'job.completed', '${tech.userId}')`))).toContain("row-level security");
    expect(await dbError(raw(desk, `update work_events set kind = 'job.x'`))).toContain("permission denied");
  });

  it("can't create, edit, cancel or book", async () => {
    const { id, customer: c, visit } = await jobFor([tech]);
    const step = async () => { await addChecklist(desk, id, { step: "One" }); return (await getJob(tech, id))!.steps[0]!.id; };
    await checkStep(tech, await step(), true);
    for (const p of [() => createJob(tech, c, J), () => updateJob(tech, id, J), () => cancelJob(tech, id, "x"), () => reopenJob(tech, id), () => bookAppointment(tech, { type: "job", id }, V), () => cancelAppointment(tech, visit), () => addChecklist(tech, id, { step: "x" })]) await expect(p()).rejects.toThrow("permission");
  });
});

describe("job photos", () => {
  let s3: Awaited<ReturnType<typeof fakeS3>>;
  beforeAll(async () => {
    s3 = await fakeS3();
    Object.assign(process.env, { S3_ENDPOINT: s3.endpoint, S3_BUCKET: "bucket", S3_ACCESS_KEY_ID: "k", S3_SECRET_ACCESS_KEY: "s", S3_REGION: "auto" });
  });
  afterAll(async () => { for (const k of ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) delete process.env[k]; await s3.close(); });

  it("are added by the crew, seen only on their jobs, and deleted by who added them", async () => {
    const { id, customer: c } = await jobFor([tech]);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
    const up = async (by: Person) => { const u = await startUpload(by, { job: id, phase: "before" }, { name: "sink.png", size: png.length }); await fetch(u.url, { method: "PUT", body: png }); await finishUpload(by, u.id); return u.id; };
    const mine = await up(tech), office = await up(desk);
    expect((await listJobFiles(tech, id)).map((f) => [f.phase, f.previewType])).toEqual([["before", "image/png"], ["before", "image/png"]]);
    expect(await fileLink(tech, mine)).toContain("http");
    expect(await fileLink(tech2, mine)).toBeNull();
    await expect(startUpload(tech2, { job: id, phase: "after" }, { name: "x.png", size: 5 })).rejects.toThrow("no longer assigned");
    await expect(startUpload(tech, { customer: c }, { name: "x.png", size: 5 })).rejects.toThrow("permission");
    await expect(deleteFile(tech, office)).rejects.toThrow("already deleted");
    await deleteFile(tech, mine);
    await deleteFile(desk, office);
  });
});

describe("around the edges", () => {
  it("merging customers moves their jobs and appointments; deleting erases them", async () => {
    const [keep, other] = [await customer(desk, "Keep"), await customer(desk, "Other")];
    const id = await createJob(desk, other, J);
    await bookAppointment(desk, { type: "customer", id: other }, { ...V, title: "Chat", date: "2029-01-01" });
    await mergeCustomers(manager, keep, other);
    expect((await getJob(desk, id))!.job.customerId).toBe(keep);
    expect((await listSchedule(desk, "2029-01-01", "2029-01-01"))[0]).toMatchObject({ who: "Keep" });
    await deleteCustomer(w.owner, keep);
    expect(await getJob(desk, id)).toBeNull();
  });

  it("another business sees and changes none of it", async () => {
    const { id, visit } = await jobFor([tech]);
    expect(await getJob(rival.owner, id)).toBeNull();
    await expect(cancelAppointment(rival.owner, visit)).rejects.toThrow("cancelled or moved");
    await expect(bookAppointment(rival.owner, { type: "job", id }, V)).rejects.toThrow("doesn't exist");
    await expect(bookAppointment(rival.owner, { type: "job", id: (await createJob(rival.owner, ((await createCustomer(rival.owner, { kind: "person", name: "Z", email: "", phone: "", tags: "" }, true)) as { id: string }).id, J)) }, { ...V, people: [tech.userId] })).rejects.toThrow("can't be assigned");
    for (const t of ["jobs", "appointments", "appointment_people", "job_checklist_items", "job_time", "work_events"]) expect((await raw(rival.owner, `select 1 from ${t} where tenant_id = '${w.tenantId}'`)).length, t).toBe(0);
  });

  it("turning the feature off stops it, and every change is in the activity log", async () => {
    const { id } = await jobFor([]);
    expect((await listActivity(w.owner)).map((a) => a.action)).toContain("job.created");
    await setModule(w.owner, "jobs", false);
    await expect(getJob(desk, id)).rejects.toThrow();
    await setModule(w.owner, "jobs", true);
    expect(await getJob(desk, id)).not.toBeNull();
  });
});
