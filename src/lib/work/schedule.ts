import "server-only";
import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { schema, type Tx } from "@/db";
import type { JobStatus } from "@/db/schema";
import { editableCustomer } from "@/lib/customers/service";
import { UserError } from "@/lib/errors";
import { wallClock } from "@/lib/format";
import { dateOnly, optionalText } from "@/lib/input";
import { inModule } from "@/lib/modules/config";
import type { Config } from "@/lib/modules/registry";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { assignee } from "@/lib/workspace/people";
import { record, workspaceNow } from "./events";

const { appointments, appointmentPeople, jobs, customers, leads, users } = schema;

export type Target = { type: "job" | "customer" | "lead"; id: string };
const column = (t: Target) => ({ job: { jobId: t.id }, customer: { customerId: t.id }, lead: { leadId: t.id } })[t.type];

export const AppointmentInput = z.object({
  title: optionalText("a title", 160),
  notes: optionalText("the notes", 2000),
  date: dateOnly,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a start time."),
  minutes: z.coerce.number("Choose how long it takes.").int().min(5, "Choose how long it takes.").max(14 * 1440, "Use at most 14 days."),
  people: z.array(z.uuid("Choose people from the list.")).max(50).transform((p) => [...new Set(p)]),
});
/** Another visit at the same time, or a reason from their hours or time off. */
export type Conflict = { person: string; title: string; startsAt: Date; endsAt: Date } | { person: string; away: string };
export type Booking = { id: string } | { conflicts: Conflict[] };

// A visit planned for after its job was finished no longer happens. It comes back if the job is reopened.
const live = (a: string, j: string) => sql.raw(`(${a}.cancelled_at is null and (${j}.id is null or ${j}.status in ('open', 'in_progress') or (${j}.status = 'completed' and ${a}.starts_at <= ${j}.completed_at)))`);

/** Customers booking in the portal take the same lock alone, so the two can't give out one slot twice. */
const holdCalendar = (tx: Tx, actor: Actor) => tx.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended(${actor.tenantId}::text, 4))`);

async function awayFor(tx: Tx, people: string[], startsAt: Date, endsAt: Date): Promise<Conflict[]> {
  const rows = await tx.execute<{ person: string; off_from: string | null; off_to: string | null; starts: string | null; ends: string | null }>(sql`
    with v as (select ${startsAt.toISOString()}::timestamptz at time zone s.timezone as a, ${endsAt.toISOString()}::timestamptz at time zone s.timezone as b from ${schema.tenantSettings} s)
    select u.name as person, o.starts_on::text as off_from, o.ends_on::text as off_to, to_char(h.starts, 'HH24:MI') as starts, to_char(h.ends, 'HH24:MI') as ends
    from v cross join ${users} u
      left join lateral (select * from app.people_off(v.a::date, (v.b - interval '1 second')::date) x where x.user_id = u.id order by x.starts_on limit 1) o on true
      left join ${schema.workHours} h on h.user_id = u.id and h.weekday = extract(isodow from v.a)
    where u.id in ${people} and (o.user_id is not null or (
      -- Hours are only compared for a visit within one day, and for people who have any.
      v.a::date = (v.b - interval '1 second')::date and exists (select 1 from ${schema.workHours} w where w.user_id = u.id)
      and not coalesce(v.a::time >= h.starts and v.b <= v.a::date + h.ends, false)))
    order by u.name`);
  const date = (d: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  return rows.map((r) => ({ person: r.person, away: r.off_from ? `off ${r.off_from === r.off_to ? date(r.off_from) : `${date(r.off_from)} to ${date(r.off_to!)}`}` : r.starts ? `works ${wallClock(r.starts)} to ${wallClock(r.ends!)} that day` : "doesn't usually work that day" }));
}

async function conflictsFor(tx: Tx, config: Config, people: string[], startsAt: Date, endsAt: Date, except?: string): Promise<Conflict[]> {
  if (!people.length) return [];
  const away = config.modules.staff.enabled ? await awayFor(tx, people, startsAt, endsAt) : [];
  const rows = await tx.execute<{ person: string; title: string; starts_at: string | Date; ends_at: string | Date }>(sql`
    select u.name as person, coalesce(a.title, j.title) as title, a.starts_at, a.ends_at
    from ${appointments} a join ${appointmentPeople} p on p.appointment_id = a.id join ${users} u on u.id = p.user_id left join ${jobs} j on j.id = a.job_id
    where p.user_id in ${people} and ${live("a", "j")} and a.starts_at < ${endsAt.toISOString()}::timestamptz and a.ends_at > ${startsAt.toISOString()}::timestamptz ${except ? sql`and a.id <> ${except}` : sql``}
    order by a.starts_at, u.name limit 10`);
  return [...away, ...rows.map((r) => ({ person: r.person, title: r.title, startsAt: new Date(r.starts_at), endsAt: new Date(r.ends_at) }))];
}

/** A date and clock time where the business is, as a moment. */
export async function moment(tx: Tx, date: string, time: string, timezone: string) {
  const [r] = await tx.execute<{ at: string | Date }>(sql`select (${`${date} ${time}`}::timestamp at time zone ${timezone}) as at`);
  return new Date(r!.at);
}

/** What is being booked, checked. Technicians have no access to leads, so they can't be sent to one. */
async function target(tx: Tx, t: Target) {
  if (t.type === "customer") return { name: (await editableCustomer(tx, t.id)).name, access: "jobs.view" as const };
  if (t.type === "lead") {
    const [l] = await tx.select({ name: leads.name }).from(leads).where(eq(leads.id, t.id));
    if (!l) throw new UserError("That lead doesn't exist any more.");
    return { name: l.name, access: "leads.view" as const };
  }
  const [j] = await tx.select({ number: jobs.number, title: jobs.title, status: jobs.status }).from(jobs).where(eq(jobs.id, t.id));
  if (!j) throw new UserError("That job doesn't exist any more.");
  if (j.status === "completed" || j.status === "cancelled") throw new UserError(`This job is ${j.status}. Reopen it to book another visit.`);
  return { name: `${j.number}, ${j.title}`, access: "jobs.view" as const };
}

async function setPeople(tx: Tx, actor: Actor, appointmentId: string, people: string[], access: "jobs.view" | "leads.view", before: string[] = []) {
  const names: string[] = [];
  for (const p of people) if (!before.includes(p)) names.push((await assignee(tx, p, access))!);
  const gone = before.filter((p) => !people.includes(p));
  if (gone.length) await tx.delete(appointmentPeople).where(and(eq(appointmentPeople.appointmentId, appointmentId), inArray(appointmentPeople.userId, gone)));
  const added = people.filter((p) => !before.includes(p));
  if (added.length) await tx.insert(appointmentPeople).values(added.map((userId) => ({ tenantId: actor.tenantId, appointmentId, userId })));
  return names;
}

/** Saves nothing when someone is already busy then, unless told to book it anyway. */
export async function bookAppointment(actor: Actor, t: Target, raw: z.input<typeof AppointmentInput>, anyway = false): Promise<Booking> {
  const { date, time, minutes, people, ...input } = AppointmentInput.parse(raw);
  if (t.type !== "job" && !input.title) throw new UserError("Enter what the appointment is for.");
  return inModule(actor, "jobs.edit", async (tx, config) => {
    const { name, access } = await target(tx, t);
    const { timezone } = await workspaceNow(tx);
    const startsAt = await moment(tx, date, time, timezone);
    const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
    await holdCalendar(tx, actor);
    if (!anyway) {
      const conflicts = await conflictsFor(tx, config, people, startsAt, endsAt);
      if (conflicts.length) return { conflicts };
    }
    const [a] = await tx.insert(appointments).values({ tenantId: actor.tenantId, ...column(t), ...input, startsAt, endsAt, createdBy: actor.userId }).returning({ id: appointments.id });
    const who = await setPeople(tx, actor, a!.id, people, access);
    await log(tx, actor, t, "booked", { name, title: input.title ?? name, at: startsAt.toISOString(), who });
    return { id: a!.id };
  });
}

const log = (tx: Tx, actor: Actor, t: Target, what: "booked" | "changed" | "cancelled", details: Record<string, unknown>) =>
  t.type === "job" ? record(tx, actor, { job: t.id }, `visit_${what}`, details) : writeAudit(tx, actor, `appointment.${what}`, { entityType: t.type, entityId: t.id, details });

async function lockAppointment(tx: Tx, id: string) {
  const [a] = await tx.select().from(appointments).where(and(eq(appointments.id, id), isNull(appointments.cancelledAt))).for("update");
  if (!a) throw new UserError("That appointment was cancelled or moved by someone else. Reload the page.");
  const t: Target = a.jobId ? { type: "job", id: a.jobId } : a.customerId ? { type: "customer", id: a.customerId } : { type: "lead", id: a.leadId! };
  const people = (await tx.select({ id: appointmentPeople.userId }).from(appointmentPeople).where(eq(appointmentPeople.appointmentId, id))).map((p) => p.id);
  return { a, t, people };
}

async function change(tx: Tx, actor: Actor, config: Config, id: string, next: { startsAt: Date; endsAt: Date; people: string[]; title?: string | null; notes?: string | null }, anyway: boolean): Promise<Booking> {
  const { a, t, people: before } = await lockAppointment(tx, id);
  const { name, access } = await target(tx, t);
  await holdCalendar(tx, actor);
  if (!anyway) {
    const conflicts = await conflictsFor(tx, config, next.people, next.startsAt, next.endsAt, id);
    if (conflicts.length) return { conflicts };
  }
  const { people, ...values } = next;
  if (t.type !== "job" && values.title === null) throw new UserError("Enter what the appointment is for.");
  await tx.update(appointments).set({ ...values, updatedAt: new Date() }).where(eq(appointments.id, id));
  const who = await setPeople(tx, actor, id, people, access, before);
  const moved = a.startsAt.getTime() !== next.startsAt.getTime();
  await log(tx, actor, t, "changed", { name, title: values.title ?? a.title ?? name, at: next.startsAt.toISOString(), ...(moved ? { from: a.startsAt.toISOString() } : {}), who });
  return { id };
}

export async function updateAppointment(actor: Actor, id: string, raw: z.input<typeof AppointmentInput>, anyway = false): Promise<Booking> {
  const { date, time, minutes, ...input } = AppointmentInput.parse(raw);
  return inModule(actor, "jobs.edit", async (tx, config) => {
    const startsAt = await moment(tx, date, time, (await workspaceNow(tx)).timezone);
    return change(tx, actor, config, id, { ...input, startsAt, endsAt: new Date(startsAt.getTime() + minutes * 60_000) }, anyway);
  });
}

/** From dragging on the calendar: to another day at the same clock time, or from one person to another. */
export async function moveAppointment(actor: Actor, id: string, to: { date?: string; from?: string | null; to?: string | null }, anyway = false): Promise<Booking> {
  if (to.date) dateOnly.parse(to.date);
  return inModule(actor, "jobs.edit", async (tx, config) => {
    const { a, people } = await lockAppointment(tx, id);
    const length = a.endsAt.getTime() - a.startsAt.getTime();
    let startsAt = a.startsAt;
    if (to.date) {
      const { timezone } = await workspaceNow(tx);
      const [r] = await tx.execute<{ t: string }>(sql`select to_char(${a.startsAt.toISOString()}::timestamptz at time zone ${timezone}, 'HH24:MI') as t`);
      startsAt = await moment(tx, to.date, r!.t, timezone);
    }
    const next = to.from === undefined && to.to === undefined ? people : [...new Set([...people.filter((p) => p !== to.from), ...(to.to ? [to.to] : [])])];
    return change(tx, actor, config, id, { startsAt, endsAt: new Date(startsAt.getTime() + length), people: next }, anyway);
  });
}

export const cancelAppointment = (actor: Actor, id: string) =>
  inModule(actor, "jobs.edit", async (tx) => {
    const { a, t } = await lockAppointment(tx, id);
    await tx.update(appointments).set({ cancelledAt: new Date(), updatedAt: new Date() }).where(eq(appointments.id, id));
    const [name] = t.type === "job" ? await tx.select({ n: sql<string>`${jobs.number} || ', ' || ${jobs.title}` }).from(jobs).where(eq(jobs.id, t.id)) : [{ n: a.title! }];
    await log(tx, actor, t, "cancelled", { name: name?.n, title: a.title ?? name?.n, at: a.startsAt.toISOString() });
  });

// --------------------------------------------------------------------------- reading

export type Visit = {
  id: string; title: string; notes: string | null; startsAt: Date; endsAt: Date; people: { id: string; name: string }[];
  target: Target; who: string; phone: string | null; address: string | null; jobNumber: number | null; jobStatus: JobStatus | null; ownTitle: string | null;
};

/** Technicians get their own calendar whatever they ask for: the database shows them nothing else. */
async function readVisits(tx: Tx, where: SQL, order: SQL = sql`a.starts_at, a.id`, limit = 1000): Promise<Visit[]> {
  const rows = await tx.execute<{
    id: string; title: string; own_title: string | null; notes: string | null; starts_at: string | Date; ends_at: string | Date; job_id: string | null; lead_id: string | null; customer_id: string | null;
    who: string; phone: string | null; address: string | null; number: number | null; status: JobStatus | null; people: Visit["people"];
  }>(sql`
    select a.id, coalesce(a.title, j.title) as title, a.title as own_title, a.notes, a.starts_at, a.ends_at, a.job_id, a.lead_id, a.customer_id,
      coalesce(c.name, l.name) as who, coalesce(c.phone, l.phone) as phone, j.number, j.status,
      coalesce(l.address, case when d.id is not null then concat_ws(', ', d.line1, d.line2, d.city, concat_ws(' ', d.region, d.postal_code)) end) as address,
      coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) order by u.name) from ${appointmentPeople} p join ${users} u on u.id = p.user_id where p.appointment_id = a.id), '[]') as people
    from ${appointments} a left join ${jobs} j on j.id = a.job_id left join ${leads} l on l.id = a.lead_id left join ${customers} c on c.id = coalesce(a.customer_id, j.customer_id)
      left join lateral (select * from ${schema.customerAddresses} x where x.customer_id = c.id and (x.id = j.address_id or j.id is null) order by x.created_at limit 1) d on true
    where ${where} order by ${order} limit ${limit}`);
  return rows.map((r) => ({
    id: r.id, title: r.title, ownTitle: r.own_title, notes: r.notes, startsAt: new Date(r.starts_at), endsAt: new Date(r.ends_at), people: r.people, who: r.who, phone: r.phone, address: r.address, jobNumber: r.number, jobStatus: r.status,
    target: r.job_id ? { type: "job", id: r.job_id } : r.lead_id ? { type: "lead", id: r.lead_id } : { type: "customer", id: r.customer_id! },
  }));
}

/** Everything that touches the days from `from` to `to`, both included, in the business's time zone. */
export const listSchedule = (actor: Actor, from: string, to: string, person?: string) =>
  inModule(actor, "jobs.view", (tx, config) =>
    readVisits(tx, sql`${live("a", "j")} ${config.modules.sales.enabled ? sql`` : sql`and a.lead_id is null`}
      and a.ends_at > (select (${from}::date)::timestamp at time zone s.timezone from ${schema.tenantSettings} s) and a.starts_at < (select (${to}::date + 1)::timestamp at time zone s.timezone from ${schema.tenantSettings} s)
      ${person === "none" ? sql`and not exists (select 1 from ${appointmentPeople} p where p.appointment_id = a.id)` : person ? sql`and exists (select 1 from ${appointmentPeople} p where p.appointment_id = a.id and p.user_id = ${person})` : sql``}`));

/** A customer's include the visits for their jobs. Latest first, without cancelled ones. */
export const appointmentsFor = (actor: Actor, t: Target) =>
  inModule(actor, "jobs.view", (tx) =>
    readVisits(tx, sql`${live("a", "j")} and ${t.type === "job" ? sql`a.job_id = ${t.id}` : t.type === "lead" ? sql`a.lead_id = ${t.id}` : sql`(a.customer_id = ${t.id} or j.customer_id = ${t.id})`}`, sql`a.starts_at desc, a.id`, 50));
