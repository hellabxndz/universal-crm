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

const { portalMessages, portalAccounts, serviceRequests, agreements, timelineEntries, followUps, leads, customers, users, tenantSettings, jobs, estimates, invoices, workEvents } = schema;

/** What a follow-up is attached to. Notes can also be on a job. */
export type Subject = { type: "customer" | "lead"; id: string };
export type NoteSubject = Subject | { type: "job"; id: string };
const viewOf = (s: NoteSubject): Permission => ({ lead: "leads.view", customer: "customers.view", job: "jobs.view" } as const)[s.type];
const editOf = (s: NoteSubject): Permission => ({ lead: "leads.edit", customer: "customers.edit", job: "jobs.work" } as const)[s.type];
const columns = (s: NoteSubject) => ({ lead: { leadId: s.id }, customer: { customerId: s.id }, job: { jobId: s.id } })[s.type];

async function subjectName(tx: Tx, s: NoteSubject) {
  if (s.type === "customer") return (await editableCustomer(tx, s.id)).name;
  const t = s.type === "lead" ? leads : jobs;
  const [l] = await tx.select({ name: s.type === "lead" ? leads.name : jobs.title }).from(t).where(eq(t.id, s.id));
  if (!l) throw new UserError(`That ${s.type} doesn't exist any more.`);
  return l.name;
}

export type TimelineItem = {
  id: string; type: "entry" | "event"; kind: string; direction: "in" | "out" | null; body: string | null; details: Record<string, unknown>;
  at: Date; who: string | null; author_id: string | null;
  /** The lead, job, estimate or invoice it happened on. */
  on_type: "lead" | "job" | "estimate" | "invoice" | null; on_id: string | null; on_name: string | null;
};

/** Notes, logged contact and the history of their leads and work, newest first. Leaves out features that are turned off. */
export const getTimeline = (actor: Actor, s: NoteSubject, limit = 100) =>
  inModule(actor, viewOf(s), async (tx, config): Promise<TimelineItem[]> => {
    const on = { sales: config.modules.sales.enabled, jobs: config.modules.jobs.enabled, billing: config.modules.billing.enabled && can(actor.role, "estimates.view") };
    const theirs = (of: "lead" | "job") => (s.type === "customer" ? ((of === "lead" ? on.sales : on.jobs) ? sql`${sql.raw(of === "lead" ? "l" : "j")}.customer_id = ${s.id}` : sql`false`) : s.type === of ? sql`${sql.raw(of === "lead" ? "l" : "j")}.id = ${s.id}` : sql`false`);
    const document = s.type === "customer" && on.billing ? sql`(e.customer_id = ${s.id} or i.customer_id = ${s.id})` : s.type === "lead" && on.billing ? sql`e.lead_id = ${s.id}` : s.type === "job" && on.billing ? sql`i.job_id = ${s.id}` : sql`false`;
    // What the customer did in the portal, and what was sent to them there. Same columns as the rest.
    const portal = s.type === "customer" && config.modules.portal.enabled && can(actor.role, "portal.use") ? sql`
        union all
        select x.id, 'event', 'portal.message', case when x.from_customer then 'in' else 'out' end, x.body, '{}'::jsonb, x.created_at, coalesce(p.name, u.name), null, null, null::uuid, null
        from ${portalMessages} x left join ${portalAccounts} p on p.id = x.account_id left join ${users} u on u.id = x.author_id where x.customer_id = ${s.id}
        union all
        select x.id, 'event', 'portal.request', null, x.details, '{}'::jsonb, x.created_at, p.name, null, null, null::uuid, null from ${serviceRequests} x left join ${portalAccounts} p on p.id = x.account_id where x.customer_id = ${s.id}
        union all
        select x.id, 'event', 'agreement.sent', null, null, jsonb_build_object('title', x.title), x.created_at, u.name, null, null, null::uuid, null from ${agreements} x left join ${users} u on u.id = x.created_by where x.customer_id = ${s.id}
        union all
        select x.id, 'event', 'agreement.' || x.status, null, x.decline_reason, jsonb_build_object('title', x.title), x.decided_at, x.signer_name, null, null, null::uuid, null from ${agreements} x where x.customer_id = ${s.id} and x.status in ('signed', 'declined')` : sql``;
    const rows = await tx.execute<Omit<TimelineItem, "at"> & { at: string | Date }>(sql`
      select * from (
        select x.id, 'entry' as type, x.kind, x.direction, x.body, '{}'::jsonb as details, x.occurred_at as at, u.name as who, x.author_id,
          case when l.id is not null then 'lead' when j.id is not null then 'job' end as on_type, coalesce(l.id, j.id) as on_id, coalesce(l.name, j.number || ', ' || j.title) as on_name
        from ${timelineEntries} x left join ${leads} l on l.id = x.lead_id left join ${jobs} j on j.id = x.job_id left join ${users} u on u.id = x.author_id
        where ${s.type === "customer" ? sql`x.customer_id = ${s.id} or` : sql``} ${theirs("lead")} or ${theirs("job")}
        union all
        select x.id, 'event', x.kind, null, null, x.details, x.created_at, u.name, null, 'lead', l.id, l.name
        from ${schema.leadEvents} x join ${leads} l on l.id = x.lead_id left join ${users} u on u.id = x.actor_user_id where ${theirs("lead")}
        union all
        select x.id, 'event', x.kind, null, null, x.details, x.created_at, u.name, null, case when j.id is not null then 'job' when e.id is not null then 'estimate' else 'invoice' end, coalesce(j.id, e.id, i.id),
          coalesce(j.number || ', ' || j.title, 'Estimate ' || e.number, 'Invoice ' || i.number)
        from ${workEvents} x left join ${jobs} j on j.id = x.job_id left join ${estimates} e on e.id = x.estimate_id left join ${invoices} i on i.id = x.invoice_id left join ${users} u on u.id = x.actor_user_id
        where ${theirs("job")} or ${document}
        ${portal}
      ) t order by at desc, id, kind limit ${limit}`);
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

export async function addEntry(actor: Actor, s: NoteSubject, raw: z.input<typeof EntryInput>) {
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

/** Technicians see and delete only notes on their own jobs; the database enforces it. */
export const deleteEntry = (actor: Actor, entryId: string) =>
  inModule(actor, can(actor.role, "customers.edit") ? "customers.edit" : "jobs.work", async (tx) => {
    const [e] = await tx.select().from(timelineEntries).where(eq(timelineEntries.id, entryId));
    if (!e) throw new UserError("That entry was already deleted.");
    if (e.authorId !== actor.userId && !canDeleteOthers(actor)) throw new ForbiddenError("Only its author or a manager can delete this.");
    await tx.delete(timelineEntries).where(eq(timelineEntries.id, entryId));
    await writeAudit(tx, actor, "timeline.deleted", { entityType: e.leadId ? "lead" : e.jobId ? "job" : "customer", entityId: e.leadId ?? e.jobId ?? e.customerId!, details: { kind: e.kind } });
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

/** What happened to one estimate or invoice, newest first. */
export const documentHistory = (actor: Actor, type: "estimate" | "invoice", id: string) =>
  inModule(actor, type === "estimate" ? "estimates.view" : "invoices.view", async (tx): Promise<TimelineItem[]> =>
    (await tx.select({ id: workEvents.id, kind: workEvents.kind, details: workEvents.details, at: workEvents.createdAt, who: users.name }).from(workEvents).leftJoin(users, eq(users.id, workEvents.actorUserId))
      .where(eq(type === "estimate" ? workEvents.estimateId : workEvents.invoiceId, id)).orderBy(sql`${workEvents.createdAt} desc, ${workEvents.id}`).limit(100))
      .map((e) => ({ ...e, details: e.details as Record<string, unknown>, type: "event", direction: null, body: null, author_id: null, on_type: type, on_id: id, on_name: null })));
