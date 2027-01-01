import "server-only";
import { and, asc, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Tx } from "@/db";
import { ENTRY_KINDS, type EntryKind } from "@/db/schema";
import { ForbiddenError, UserError } from "@/lib/errors";
import { todayIn } from "@/lib/format";
import { dateOnly, optionalId, text } from "@/lib/input";
import { inModule } from "@/lib/modules/config";
import { can, type Permission } from "@/lib/permissions";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { assignee } from "@/lib/workspace/people";
import { editableCustomer } from "./service";

const { timelineEntries, followUps, leads, customers, users, tenantSettings } = schema;

/** What a note or follow-up is attached to. */
export type Subject = { type: "customer" | "lead"; id: string };
const viewOf = (s: Subject): Permission => (s.type === "lead" ? "leads.view" : "customers.view");
const editOf = (s: Subject): Permission => (s.type === "lead" ? "leads.edit" : "customers.edit");
const columns = (s: Subject) => (s.type === "lead" ? { leadId: s.id } : { customerId: s.id });

async function subjectName(tx: Tx, s: Subject) {
  if (s.type === "customer") return (await editableCustomer(tx, s.id)).name;
  const [l] = await tx.select({ name: leads.name }).from(leads).where(eq(leads.id, s.id));
  if (!l) throw new UserError("That lead doesn't exist any more.");
  return l.name;
}

export type TimelineItem = {
  id: string; type: "entry" | "event"; kind: string; direction: "in" | "out" | null; body: string | null; details: Record<string, string>;
  at: Date; who: string | null; author_id: string | null; lead_id: string | null; lead_name: string | null;
};

/** Notes, logged contact and lead history, newest first. A customer's includes that of their leads. */
export const getTimeline = (actor: Actor, s: Subject, limit = 100) =>
  inModule(actor, viewOf(s), async (tx, config): Promise<TimelineItem[]> => {
    const withLeads = config.modules.sales.enabled;
    const mine = s.type === "lead" ? sql`x.lead_id = ${s.id}` : withLeads ? sql`(x.customer_id = ${s.id} or l.customer_id = ${s.id})` : sql`x.customer_id = ${s.id}`;
    const ofLead = s.type === "lead" ? sql`x.lead_id = ${s.id}` : withLeads ? sql`l.customer_id = ${s.id}` : sql`false`;
    const rows = await tx.execute<Omit<TimelineItem, "at"> & { at: string | Date }>(sql`
      select * from (
        select x.id, 'entry' as type, x.kind, x.direction, x.body, '{}'::jsonb as details, x.occurred_at as at, u.name as who, x.author_id, l.id as lead_id, l.name as lead_name
        from ${timelineEntries} x left join ${leads} l on l.id = x.lead_id left join ${users} u on u.id = x.author_id where ${mine}
        union all
        select x.id, 'event', x.kind, null, null, x.details, x.created_at, u.name, null, l.id, l.name
        from ${schema.leadEvents} x join ${leads} l on l.id = x.lead_id left join ${users} u on u.id = x.actor_user_id where ${ofLead}
      ) t order by at desc, id limit ${limit}`);
    return rows.map((r) => ({ ...r, at: new Date(r.at) }));
  });

export const EntryInput = z
  .object({
    kind: z.enum(ENTRY_KINDS, "Choose what to log."),
    direction: z.enum(["in", "out"]).nullable(),
    body: text("what happened", 10_000),
    on: dateOnly,
  })
  .transform((v) => ({ ...v, direction: hasDirection(v.kind) ? (v.direction ?? "out") : null }));
export const hasDirection = (k: EntryKind) => k === "call" || k === "email" || k === "text";

export async function addEntry(actor: Actor, s: Subject, raw: z.input<typeof EntryInput>) {
  const input = EntryInput.parse(raw);
  await inModule(actor, editOf(s), async (tx) => {
    const name = await subjectName(tx, s);
    const [{ timezone }] = (await tx.select({ timezone: tenantSettings.timezone }).from(tenantSettings)) as [{ timezone: string }];
    const today = todayIn(timezone);
    if (input.on > today) throw new UserError("That date is in the future. Add a follow-up instead.");
    // Something logged for an earlier day has no known time, so it is placed at midday there.
    const occurredAt = input.on === today ? sql`now()` : sql`(${input.on} || ' 12:00')::timestamp at time zone ${timezone}`;
    await tx.insert(timelineEntries).values({ tenantId: actor.tenantId, ...columns(s), kind: input.kind, direction: input.direction, body: input.body, authorId: actor.userId, occurredAt });
    await writeAudit(tx, actor, "timeline.added", { entityType: s.type, entityId: s.id, details: { kind: input.kind, name } });
  });
}

export const deleteEntry = (actor: Actor, entryId: string) =>
  inModule(actor, "customers.edit", async (tx) => {
    const [e] = await tx.select().from(timelineEntries).where(eq(timelineEntries.id, entryId));
    if (!e) throw new UserError("That entry was already deleted.");
    if (e.authorId !== actor.userId && !canDeleteOthers(actor)) throw new ForbiddenError("Only its author or a manager can delete this.");
    await tx.delete(timelineEntries).where(eq(timelineEntries.id, entryId));
    await writeAudit(tx, actor, "timeline.deleted", { entityType: e.leadId ? "lead" : "customer", entityId: e.leadId ?? e.customerId!, details: { kind: e.kind } });
  });
export const canDeleteOthers = (actor: Pick<Actor, "role">) => can(actor.role, "customers.merge");

// ------------------------------------------------------------------------ follow-ups

export const FollowUpInput = z.object({ title: text("what to do", 200), dueOn: dateOnly, assignedTo: optionalId });

export async function addFollowUp(actor: Actor, s: Subject, raw: z.input<typeof FollowUpInput>) {
  const input = FollowUpInput.parse(raw);
  await inModule(actor, editOf(s), async (tx) => {
    const name = await subjectName(tx, s);
    const who = await assignee(tx, input.assignedTo, viewOf(s));
    await tx.insert(followUps).values({ tenantId: actor.tenantId, ...columns(s), ...input, createdBy: actor.userId });
    await writeAudit(tx, actor, "follow_up.added", { entityType: s.type, entityId: s.id, details: { title: input.title, name, who } });
  });
}

/** Completing is the everyday act; `done: false` undoes it. */
export const setFollowUpDone = (actor: Actor, id: string, done: boolean) =>
  inModule(actor, "customers.edit", async (tx) => {
    const [f] = await tx.update(followUps).set({ completedAt: done ? new Date() : null, completedBy: done ? actor.userId : null })
      .where(and(eq(followUps.id, id), done ? isNull(followUps.completedAt) : isNotNull(followUps.completedAt)))
      .returning({ title: followUps.title, leadId: followUps.leadId, customerId: followUps.customerId });
    if (!f) return;
    await writeAudit(tx, actor, done ? "follow_up.done" : "follow_up.reopened", { entityType: f.leadId ? "lead" : "customer", entityId: f.leadId ?? f.customerId!, details: { title: f.title } });
  });

export const deleteFollowUp = (actor: Actor, id: string) =>
  inModule(actor, "customers.edit", async (tx) => {
    const [f] = await tx.delete(followUps).where(eq(followUps.id, id)).returning({ title: followUps.title, leadId: followUps.leadId, customerId: followUps.customerId });
    if (f) await writeAudit(tx, actor, "follow_up.deleted", { entityType: f.leadId ? "lead" : "customer", entityId: f.leadId ?? f.customerId!, details: { title: f.title } });
  });

const doer = alias(users, "doer");
const followUpFields = {
  id: followUps.id, title: followUps.title, dueOn: followUps.dueOn, completedAt: followUps.completedAt, assignedTo: followUps.assignedTo, assignee: doer.name,
  leadId: followUps.leadId, customerId: followUps.customerId, leadName: leads.name, customerName: customers.name,
};
export type FollowUp = Awaited<ReturnType<typeof listFollowUps>>[number];

/** Open ones first by date, then recently completed. */
export const listFollowUps = (actor: Actor, s: Subject) =>
  inModule(actor, viewOf(s), (tx) =>
    tx.select(followUpFields).from(followUps)
      .leftJoin(doer, eq(doer.id, followUps.assignedTo)).leftJoin(leads, eq(leads.id, followUps.leadId)).leftJoin(customers, eq(customers.id, followUps.customerId))
      .where(s.type === "lead" ? eq(followUps.leadId, s.id) : sql`(${followUps.customerId} = ${s.id} or ${leads.customerId} = ${s.id})`)
      .orderBy(sql`${followUps.completedAt} desc nulls first`, asc(followUps.dueOn), followUps.id).limit(50));

/** Open follow-ups due by a date: this person's, and those nobody has been given. */
export const myFollowUps = (actor: Actor, until: string) =>
  inModule(actor, "customers.view", (tx, config) =>
    tx.select(followUpFields).from(followUps)
      .leftJoin(doer, eq(doer.id, followUps.assignedTo)).leftJoin(leads, eq(leads.id, followUps.leadId)).leftJoin(customers, eq(customers.id, followUps.customerId))
      .where(and(isNull(followUps.completedAt), lte(followUps.dueOn, until), sql`(${followUps.assignedTo} = ${actor.userId} or ${followUps.assignedTo} is null)`, config.modules.sales.enabled ? undefined : isNull(followUps.leadId)))
      .orderBy(asc(followUps.dueOn), followUps.id).limit(50));
