import "server-only";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Tx } from "@/db";
import { ForbiddenError, UserError } from "@/lib/errors";
import { blankToNull, dateOnly, optionalPhone, optionalText } from "@/lib/input";
import { inModule } from "@/lib/modules/config";
import { workspaceNow } from "@/lib/work/events";
import { writeAudit, type Actor } from "@/lib/workspace/audit";

const { staffProfiles, workHours, timeOff, memberships, users } = schema;
/** 1 is Monday, as the database counts. */
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

export async function memberName(tx: Tx, userId: string) {
  const [p] = await tx.select({ name: users.name }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.userId, userId));
  if (!p) throw new UserError("That person isn't on your team.");
  return p.name;
}

const ProfileInput = z.object({ title: optionalText("the job title", 120), phone: optionalPhone, startedOn: z.preprocess(blankToNull, dateOnly.nullable()), takesBookings: z.boolean() });

export async function saveProfile(actor: Actor, userId: string, raw: z.input<typeof ProfileInput>) {
  const input = ProfileInput.parse(raw);
  await inModule(actor, "staff.manage", async (tx) => {
    const name = await memberName(tx, userId);
    await tx.insert(staffProfiles).values({ tenantId: actor.tenantId, userId, ...input }).onConflictDoUpdate({ target: [staffProfiles.tenantId, staffProfiles.userId], set: { ...input, updatedAt: new Date() } });
    await writeAudit(tx, actor, "staff.profile_saved", { entityType: "person", entityId: userId, details: { name } });
  });
}

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a start and finish time for every working day.");
const WeekInput = z.array(z.object({ weekday: z.number().int().min(1).max(7), starts: clockTime, ends: clockTime })).max(7)
  .superRefine((days, ctx) => {
    for (const d of days) if (d.ends <= d.starts) ctx.addIssue({ code: "custom", message: `${WEEKDAYS[d.weekday - 1]} has to finish after it starts.` });
  });

/** Replaces the whole week. An empty one means the hours aren't set, so bookings aren't checked against them. */
export async function saveWeek(actor: Actor, userId: string, raw: z.input<typeof WeekInput>) {
  const week = WeekInput.parse(raw);
  await inModule(actor, "staff.manage", async (tx) => {
    const name = await memberName(tx, userId);
    await tx.delete(workHours).where(eq(workHours.userId, userId));
    if (week.length) await tx.insert(workHours).values(week.map((d) => ({ tenantId: actor.tenantId, userId, ...d })));
    await writeAudit(tx, actor, "staff.hours_saved", { entityType: "person", entityId: userId, details: { name, days: week.length } });
  });
}

/** A person's details and week. Their own for everyone; anyone's for a manager. Null when they aren't on the team. */
export const getPerson = (actor: Actor, userId: string) =>
  inModule(actor, userId === actor.userId ? "staff.own" : "staff.manage", async (tx) => {
    const [person] = await tx.select({ userId: users.id, name: users.name, email: users.email, role: memberships.role, status: memberships.status, joinedAt: memberships.createdAt, profile: staffProfiles })
      .from(memberships).innerJoin(users, eq(users.id, memberships.userId)).leftJoin(staffProfiles, eq(staffProfiles.userId, memberships.userId)).where(eq(memberships.userId, userId));
    if (!person) return null;
    const week = await tx.select({ weekday: workHours.weekday, starts: workHours.starts, ends: workHours.ends }).from(workHours).where(eq(workHours.userId, userId)).orderBy(asc(workHours.weekday));
    return { ...person, week };
  });

// --------------------------------------------------------------------------- time off

const TimeOffInput = z.object({ startsOn: dateOnly, endsOn: dateOnly, note: optionalText("the note", 1000) })
  .refine((t) => t.endsOn >= t.startsOn, "The last day is before the first.")
  .refine((t) => Date.parse(t.endsOn) - Date.parse(t.startsOn) <= 366 * 86_400_000, "Use at most a year at a time.");

/** Asks for time off for oneself, or records it for someone else. An owner's own, and what a manager enters, counts right away. */
export async function askTimeOff(actor: Actor, userId: string, raw: z.input<typeof TimeOffInput>) {
  const input = TimeOffInput.parse(raw);
  const mine = userId === actor.userId;
  return inModule(actor, mine ? "staff.own" : "staff.manage", async (tx) => {
    const name = await memberName(tx, userId);
    if (mine && input.endsOn < (await workspaceNow(tx)).today) throw new UserError("Those days have passed.");
    const [clash] = await tx.select({ id: timeOff.id }).from(timeOff)
      .where(and(eq(timeOff.userId, userId), inArray(timeOff.status, ["requested", "approved"]), sql`${timeOff.startsOn} <= ${input.endsOn} and ${timeOff.endsOn} >= ${input.startsOn}`)).limit(1);
    if (clash) throw new UserError("Some of those days are already asked for or booked off. Cancel that first to change it.");
    const settled = !mine || actor.role === "owner";
    const [t] = await tx.insert(timeOff).values({ tenantId: actor.tenantId, userId, ...input, ...(settled ? { status: "approved", decidedBy: actor.userId, decidedAt: new Date() } : {}) }).returning({ id: timeOff.id });
    await writeAudit(tx, actor, settled ? "time_off.added" : "time_off.requested", { entityType: "person", entityId: userId, details: { name, from: input.startsOn, to: input.endsOn } });
    return { id: t!.id, settled };
  });
}

async function lock(tx: Tx, id: string) {
  const [t] = await tx.select({ off: timeOff, name: users.name }).from(timeOff).innerJoin(users, eq(users.id, timeOff.userId)).where(eq(timeOff.id, id)).for("update", { of: timeOff });
  if (!t) throw new UserError("That time off doesn't exist any more.");
  return t;
}

export async function decideTimeOff(actor: Actor, id: string, approve: boolean, note: string) {
  const decisionNote = optionalText("the reply", 1000).parse(note);
  await inModule(actor, "staff.manage", async (tx) => {
    const { off, name } = await lock(tx, id);
    if (off.status !== "requested") throw new UserError(`This was already ${off.status}.`);
    if (off.userId === actor.userId && actor.role !== "owner") throw new ForbiddenError("Someone else has to decide your own time off.");
    await tx.update(timeOff).set({ status: approve ? "approved" : "declined", decidedBy: actor.userId, decidedAt: new Date(), decisionNote }).where(eq(timeOff.id, id));
    await writeAudit(tx, actor, approve ? "time_off.approved" : "time_off.declined", { entityType: "person", entityId: off.userId, details: { name, from: off.startsOn, to: off.endsOn } });
  });
}

/** By the person themselves or a manager. Days already taken stay on record. */
export const cancelTimeOff = (actor: Actor, id: string) =>
  inModule(actor, "staff.own", async (tx) => {
    const { off, name } = await lock(tx, id);
    if (off.status !== "requested" && off.status !== "approved") throw new UserError(`This was already ${off.status}.`);
    if (off.endsOn < (await workspaceNow(tx)).today) throw new UserError("Those days have passed, so they stay on record.");
    await tx.update(timeOff).set({ status: "cancelled" }).where(eq(timeOff.id, id));
    await writeAudit(tx, actor, "time_off.cancelled", { entityType: "person", entityId: off.userId, details: { name, from: off.startsOn, to: off.endsOn } });
  });

const decider = alias(users, "decider");
const today = sql`(now() at time zone (select s.timezone from tenant_settings s))::date`;
const fields = {
  id: timeOff.id, userId: timeOff.userId, name: users.name, startsOn: timeOff.startsOn, endsOn: timeOff.endsOn, note: timeOff.note, status: timeOff.status, decider: decider.name, decisionNote: timeOff.decisionNote,
  past: sql<boolean>`${timeOff.endsOn} < ${today}`,
  // Visits already booked for them in those days, which someone would have to cover.
  visits: sql<number>`(select count(*)::int from appointments a join appointment_people p on p.appointment_id = a.id left join jobs j on j.id = a.job_id cross join tenant_settings s
    where p.user_id = "time_off"."user_id" and a.cancelled_at is null and (j.id is null or j.status in ('open', 'in_progress')) and a.ends_at > now()
      and (a.starts_at at time zone s.timezone)::date <= "time_off"."ends_on" and (a.ends_at at time zone s.timezone)::date >= "time_off"."starts_on")`,
};
export type TimeOff = Awaited<ReturnType<typeof timeOffOf>>[number];

export const timeOffOf = (actor: Actor, userId: string) =>
  inModule(actor, userId === actor.userId ? "staff.own" : "staff.manage", (tx) =>
    tx.select(fields).from(timeOff).innerJoin(users, eq(users.id, timeOff.userId)).leftJoin(decider, eq(decider.id, timeOff.decidedBy)).where(eq(timeOff.userId, userId)).orderBy(desc(timeOff.startsOn)).limit(50));

/** What is waiting for a decision, and who is away from today on. */
export const teamTimeOff = (actor: Actor) =>
  inModule(actor, "staff.manage", async (tx) => {
    const rows = await tx.select(fields).from(timeOff).innerJoin(users, eq(users.id, timeOff.userId)).leftJoin(decider, eq(decider.id, timeOff.decidedBy))
      .where(and(inArray(timeOff.status, ["requested", "approved"]), gte(timeOff.endsOn, today))).orderBy(asc(timeOff.startsOn), users.name).limit(200);
    return { waiting: rows.filter((r) => r.status === "requested"), away: rows.filter((r) => r.status === "approved") };
  });

/** Names and days only, for the calendar. */
export const awayBetween = (actor: Actor, from: string, to: string) =>
  inModule(actor, "staff.own", async (tx) =>
    [...(await tx.execute<{ name: string; starts_on: string; ends_on: string }>(sql`select u.name, o.starts_on::text, o.ends_on::text from app.people_off(${from}::date, ${to}::date) o join ${users} u on u.id = o.user_id order by o.starts_on, u.name`))]);
