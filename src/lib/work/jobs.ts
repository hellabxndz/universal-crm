import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, pgErrorCode, UNIQUE_VIOLATION, type Tx } from "@/db";
import type { JobStatus } from "@/db/schema";
import { editableCustomer } from "@/lib/customers/service";
import { ForbiddenError, UserError } from "@/lib/errors";
import { blankToNull, dateOnly, likeTerm, optionalId, optionalText, signature, text } from "@/lib/input";
import { inModule } from "@/lib/modules/config";
import type { JobsSettings } from "@/lib/modules/registry";
import { can } from "@/lib/permissions";
import { acceptRequest } from "@/lib/portal/staff";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { nextNumber, record, workspaceNow } from "./events";
import { moment } from "./schedule";

const { jobs, jobChecklistItems, jobTime, appointments, customers, customerAddresses, customerContacts, estimates, estimateLines, users } = schema;
export const JOB_PAGE = 50;

const hours = z.preprocess(blankToNull, z.string().trim().regex(/^\d{1,4}(\.\d{1,2})?$/, "Enter the time in hours, like 2.5.").transform((h) => Math.round(Number(h) * 60)).refine((m) => m > 0, "Enter the time in hours, like 2.5.").nullable());
export const JobInput = z.object({
  title: text("what the job is", 160),
  addressId: optionalId,
  scope: optionalText("the work to do", 10_000),
  instructions: optionalText("the notes for the crew", 5000),
  customerInstructions: optionalText("the customer's instructions", 5000),
  estimatedHours: hours,
});

const values = ({ estimatedHours, ...v }: z.output<typeof JobInput>) => ({ ...v, estimatedMinutes: estimatedHours });
const label = (j: { number: number; title: string }) => ({ number: j.number, title: j.title });

async function checkAddress(tx: Tx, customerId: string, addressId: string | null) {
  if (!addressId) return;
  const [a] = await tx.select({ id: customerAddresses.id }).from(customerAddresses).where(and(eq(customerAddresses.id, addressId), eq(customerAddresses.customerId, customerId)));
  if (!a) throw new UserError("That address isn't on this customer's record any more. Choose another.");
}

async function addSteps(tx: Tx, actor: Actor, jobId: string, settings: JobsSettings, key: string) {
  const list = settings.checklists.find((c) => c.key === key);
  if (!list) throw new UserError("That checklist was removed. Choose another.");
  const [last] = await tx.select({ n: sql<number>`coalesce(max(${jobChecklistItems.position}), 0)::int` }).from(jobChecklistItems).where(eq(jobChecklistItems.jobId, jobId));
  await tx.insert(jobChecklistItems).values(list.items.map((item, i) => ({ tenantId: actor.tenantId, jobId, position: last!.n + i + 1, label: item })));
}

/** What an approved estimate fills in on a new job. Quantities and names only: technicians don't see prices. */
export const jobFromEstimate = (actor: Actor, estimateId: string) =>
  inModule(actor, "jobs.edit", async (tx, config) => {
    if (!config.modules.billing.enabled) return null;
    const [e] = await tx.select({ id: estimates.id, number: estimates.number, title: estimates.title, status: estimates.status, customerId: estimates.customerId }).from(estimates).where(eq(estimates.id, estimateId));
    if (!e) return null;
    const lines = await tx.select({ name: estimateLines.name, quantity: estimateLines.quantity, unit: estimateLines.unit, description: estimateLines.description }).from(estimateLines).where(eq(estimateLines.estimateId, estimateId)).orderBy(asc(estimateLines.position));
    return { ...e, scope: lines.map((l) => `${l.quantity === 1 && !l.unit ? "" : `${l.quantity} ${l.unit ?? "×"} `}${l.name}${l.description ? `\n${l.description}` : ""}`).join("\n").slice(0, 10_000) };
  });

export async function createJob(actor: Actor, customerId: string, raw: z.input<typeof JobInput>, from: { estimateId?: string | null; checklist?: string; requestId?: string | null } = {}) {
  const input = JobInput.parse(raw);
  return inModule(actor, "jobs.edit", async (tx, config) => {
    const c = await editableCustomer(tx, customerId);
    await checkAddress(tx, customerId, input.addressId);
    if (from.estimateId) {
      const [e] = await tx.select({ customerId: estimates.customerId, status: estimates.status }).from(estimates).where(eq(estimates.id, from.estimateId));
      if (!e || e.customerId !== customerId) throw new UserError("That estimate belongs to a different customer.");
      if (e.status !== "approved") throw new UserError("The customer hasn't approved that estimate yet.");
    }
    const number = await nextNumber(tx, actor, "job");
    const [j] = await tx.insert(jobs).values({ tenantId: actor.tenantId, number, customerId, estimateId: from.estimateId, createdBy: actor.userId, ...values(input) }).returning({ id: jobs.id });
    if (from.checklist) await addSteps(tx, actor, j!.id, config.modules.jobs.settings, from.checklist);
    await record(tx, actor, { job: j!.id }, "created", { ...label({ number, title: input.title }), name: c.name });
    if (from.requestId) await acceptRequest(tx, actor, from.requestId, customerId, { id: j!.id, number, customer: c.name });
    return j!.id;
  });
}

/** Locked, so two people acting on the same job at once take turns. */
async function lockJob(tx: Tx, id: string, mustBe: JobStatus[] = ["open", "in_progress"]) {
  const [j] = await tx.select().from(jobs).where(eq(jobs.id, id)).for("update");
  if (!j) throw new UserError("That job doesn't exist, or it is no longer assigned to you.");
  if (!mustBe.includes(j.status)) throw new UserError(j.status === "completed" || j.status === "cancelled" ? `This job is ${j.status}. Reopen it first.` : "This job isn't finished yet.");
  return j;
}

export async function updateJob(actor: Actor, id: string, raw: z.input<typeof JobInput>) {
  const input = JobInput.parse(raw);
  await inModule(actor, "jobs.edit", async (tx) => {
    const j = await lockJob(tx, id);
    if (input.addressId !== j.addressId) await checkAddress(tx, j.customerId, input.addressId);
    await tx.update(jobs).set({ ...values(input), updatedAt: new Date() }).where(eq(jobs.id, id));
    await writeAudit(tx, actor, "job.updated", { entityType: "job", entityId: id, details: label({ number: j.number, title: input.title }) });
  });
}

/** Frees the calendar from now on. What already happened stays. */
export async function cancelJob(actor: Actor, id: string, reason: string) {
  const why = text("why it was cancelled", 1000).parse(reason);
  await inModule(actor, "jobs.edit", async (tx) => {
    const j = await lockJob(tx, id);
    await tx.update(jobTime).set({ endedAt: sql`now()` }).where(and(eq(jobTime.jobId, id), isNull(jobTime.endedAt)));
    await tx.update(appointments).set({ cancelledAt: new Date() }).where(and(eq(appointments.jobId, id), isNull(appointments.cancelledAt), gte(appointments.startsAt, sql`now()`)));
    await tx.update(jobs).set({ status: "cancelled", cancelReason: why, updatedAt: new Date() }).where(eq(jobs.id, id));
    await record(tx, actor, { job: id }, "cancelled", { ...label(j), note: why });
  });
}

/** The sign-off goes too: it was for the work as it stood then. The history keeps who signed. */
export const reopenJob = (actor: Actor, id: string) =>
  inModule(actor, "jobs.edit", async (tx) => {
    const j = await lockJob(tx, id, ["completed", "cancelled"]);
    await tx.update(jobs).set({ status: j.report ? "in_progress" : "open", completedAt: null, completedBy: null, cancelReason: null, signerName: null, signature: null, signedAt: null, updatedAt: new Date() }).where(eq(jobs.id, id));
    await record(tx, actor, { job: id }, "reopened", label(j));
  });

/** Photos stay on the customer's record, and any invoice keeps its own copy of the lines. */
export const deleteJob = (actor: Actor, id: string) =>
  inModule(actor, "jobs.supervise", async (tx) => {
    const [j] = await tx.delete(jobs).where(eq(jobs.id, id)).returning({ number: jobs.number, title: jobs.title });
    if (!j) throw new UserError("That job was already deleted.");
    await writeAudit(tx, actor, "job.deleted", { entityType: "job", entityId: id, details: j });
  });

// ------------------------------------------------------------------- work in the field

/** Starts the clock for this person. They can only be on one job at a time. */
export const startWork = async (actor: Actor, id: string) => {
  try {
    await inModule(actor, "jobs.work", async (tx) => {
      const j = await lockJob(tx, id);
      const [on] = await tx.select({ jobId: jobTime.jobId }).from(jobTime).where(and(eq(jobTime.userId, actor.userId), isNull(jobTime.endedAt)));
      if (on?.jobId === id) return;
      if (on) throw new UserError("You're still clocked in on another job. Stop that one first.");
      await tx.insert(jobTime).values({ tenantId: actor.tenantId, jobId: id, userId: actor.userId });
      if (j.status === "open") {
        await tx.update(jobs).set({ status: "in_progress", updatedAt: new Date() }).where(eq(jobs.id, id));
        await record(tx, actor, { job: id }, "started", label(j));
      }
    });
  } catch (e) {
    // Also covers a clock left running on a job they are no longer assigned to, which they can't see.
    if (pgErrorCode(e) === UNIQUE_VIOLATION) throw new UserError("You're still clocked in on another job. Stop that one, or ask the office to.");
    throw e;
  }
};

export const stopWork = (actor: Actor, id: string) =>
  inModule(actor, "jobs.work", async (tx) => {
    const done = await tx.update(jobTime).set({ endedAt: sql`now()` }).where(and(eq(jobTime.jobId, id), eq(jobTime.userId, actor.userId), isNull(jobTime.endedAt))).returning({ id: jobTime.id });
    if (!done.length) throw new UserError("You weren't clocked in on this job.");
  });

const TimeInput = z.object({ date: dateOnly, from: z.string().regex(/^\d\d:\d\d$/, "Choose a start time."), to: z.string().regex(/^\d\d:\d\d$/, "Choose an end time."), userId: z.uuid("Choose who worked.") });

/** Corrects an entry, or adds one that was missed. People fix their own time; managers fix anyone's. */
export async function saveTime(actor: Actor, jobId: string, raw: z.input<typeof TimeInput>, entryId?: string) {
  const input = TimeInput.parse(raw);
  if (input.userId !== actor.userId && !can(actor.role, "jobs.supervise")) throw new ForbiddenError("Only a manager can change someone else's time.");
  await inModule(actor, "jobs.work", async (tx) => {
    const [j] = await tx.select({ number: jobs.number, title: jobs.title }).from(jobs).where(eq(jobs.id, jobId));
    if (!j) throw new UserError("That job doesn't exist, or it is no longer assigned to you.");
    const { timezone } = await workspaceNow(tx);
    const startedAt = await moment(tx, input.date, input.from, timezone);
    let endedAt = await moment(tx, input.date, input.to, timezone);
    if (endedAt <= startedAt) endedAt = new Date(endedAt.getTime() + 86_400_000); // worked past midnight
    if (endedAt.getTime() > Date.now() + 60_000) throw new UserError("That time is in the future.");
    const [p] = await tx.select({ name: users.name }).from(users).where(eq(users.id, input.userId));
    if (!p) throw new UserError("Choose who worked.");
    if (entryId) {
      const rows = await tx.update(jobTime).set({ startedAt, endedAt }).where(and(eq(jobTime.id, entryId), eq(jobTime.jobId, jobId), eq(jobTime.userId, input.userId))).returning({ id: jobTime.id });
      if (!rows.length) throw new UserError("That time entry was removed. Reload the page.");
    } else await tx.insert(jobTime).values({ tenantId: actor.tenantId, jobId, userId: input.userId, startedAt, endedAt });
    await writeAudit(tx, actor, "job.time_saved", { entityType: "job", entityId: jobId, details: { ...label(j), who: p.name, minutes: Math.round((endedAt.getTime() - startedAt.getTime()) / 60_000) } });
  });
}

export const deleteTime = (actor: Actor, entryId: string) =>
  inModule(actor, "jobs.supervise", async (tx) => {
    const [t] = await tx.delete(jobTime).where(eq(jobTime.id, entryId)).returning({ jobId: jobTime.jobId });
    if (!t) throw new UserError("That time entry was already removed.");
    const [j] = await tx.select({ number: jobs.number, title: jobs.title }).from(jobs).where(eq(jobs.id, t.jobId));
    await writeAudit(tx, actor, "job.time_removed", { entityType: "job", entityId: t.jobId, details: label(j!) });
  });

export const checkStep = (actor: Actor, stepId: string, done: boolean) =>
  inModule(actor, "jobs.work", async (tx) => {
    const [s] = await tx.select({ jobId: jobChecklistItems.jobId, label: jobChecklistItems.label }).from(jobChecklistItems).where(eq(jobChecklistItems.id, stepId));
    if (!s) throw new UserError("That step was removed. Reload the page.");
    await lockJob(tx, s.jobId);
    await tx.update(jobChecklistItems).set({ doneAt: done ? new Date() : null, doneBy: done ? actor.userId : null }).where(eq(jobChecklistItems.id, stepId));
    await writeAudit(tx, actor, done ? "job.step_done" : "job.step_undone", { entityType: "job", entityId: s.jobId, details: { step: s.label } });
  });

/** One step that was typed in, or every step of a saved checklist. */
export const addChecklist = (actor: Actor, jobId: string, add: { step: string } | { checklist: string }) =>
  inModule(actor, "jobs.edit", async (tx, config) => {
    const j = await lockJob(tx, jobId);
    if ("checklist" in add) await addSteps(tx, actor, jobId, config.modules.jobs.settings, add.checklist);
    else {
      const step = text("the step", 200).parse(add.step);
      await tx.insert(jobChecklistItems).values({ tenantId: actor.tenantId, jobId, label: step, position: sql`(select coalesce(max(x.position), 0) + 1 from job_checklist_items x where x.job_id = ${jobId})` });
    }
    await writeAudit(tx, actor, "job.checklist_added", { entityType: "job", entityId: jobId, details: label(j) });
  });

export const removeStep = (actor: Actor, stepId: string) =>
  inModule(actor, "jobs.edit", async (tx) => {
    const [s] = await tx.delete(jobChecklistItems).where(eq(jobChecklistItems.id, stepId)).returning({ jobId: jobChecklistItems.jobId, label: jobChecklistItems.label });
    if (s) await writeAudit(tx, actor, "job.step_removed", { entityType: "job", entityId: s.jobId, details: { step: s.label } });
  });

const SignOff = z.object({ signerName: optionalText("the customer's name", 160), signature });
const CompleteInput = SignOff.extend({ report: text("what was done", 10_000) });

/** Finishing with unticked steps has to be deliberate, and the history says how many were left. */
export async function completeJob(actor: Actor, id: string, raw: z.input<typeof CompleteInput>, leaveSteps = false) {
  const { report, ...sign } = CompleteInput.parse(raw);
  if (sign.signature && !sign.signerName) throw new UserError("Enter the name of the person who signed.");
  await inModule(actor, "jobs.work", async (tx) => {
    const j = await lockJob(tx, id);
    const [left] = await tx.select({ n: sql<number>`count(*)::int` }).from(jobChecklistItems).where(and(eq(jobChecklistItems.jobId, id), isNull(jobChecklistItems.doneAt)));
    if (left!.n && !leaveSteps) throw new UserError(`${left!.n === 1 ? "1 checklist step isn't" : `${left!.n} checklist steps aren't`} ticked. Finish ${left!.n === 1 ? "it" : "them"}, or confirm that you're leaving ${left!.n === 1 ? "it" : "them"}.`);
    const running = await tx.select({ id: jobTime.id, userId: jobTime.userId, name: users.name }).from(jobTime).leftJoin(users, eq(users.id, jobTime.userId)).where(and(eq(jobTime.jobId, id), isNull(jobTime.endedAt)));
    const others = running.filter((r) => r.userId !== actor.userId);
    if (others.length && !can(actor.role, "jobs.edit")) throw new UserError(`${others.map((o) => o.name ?? "Someone").join(" and ")} ${others.length === 1 ? "is" : "are"} still clocked in on this job. Ask them to stop first.`);
    if (running.length) await tx.update(jobTime).set({ endedAt: sql`now()` }).where(inArray(jobTime.id, running.map((r) => r.id)));
    const now = new Date();
    await tx.update(jobs).set({ status: "completed", report, completedAt: now, completedBy: actor.userId, ...sign, signedAt: sign.signerName ? now : null, updatedAt: now }).where(eq(jobs.id, id));
    await record(tx, actor, { job: id }, "completed", { ...label(j), ...(left!.n ? { left: left!.n } : {}), ...(sign.signerName ? { signer: sign.signerName } : {}) });
  });
}

/** For when the customer signs after the work was already marked complete. */
export async function signOffJob(actor: Actor, id: string, raw: z.input<typeof SignOff>) {
  const sign = SignOff.parse(raw);
  if (!sign.signerName) throw new UserError("Enter the name of the person who signed.");
  await inModule(actor, "jobs.work", async (tx) => {
    const j = await lockJob(tx, id, ["completed"]);
    if (j.signedAt) throw new UserError(`${j.signerName} already signed this job off.`);
    await tx.update(jobs).set({ ...sign, signedAt: new Date(), updatedAt: new Date() }).where(eq(jobs.id, id));
    await record(tx, actor, { job: id }, "signed", { ...label(j), signer: sign.signerName });
  });
}

// --------------------------------------------------------------------------- reading

export const JOB_VIEWS = ["active", "unscheduled", "completed", "cancelled"] as const;
export type JobView = (typeof JOB_VIEWS)[number];
const nextVisit = sql<string | null>`(select min(a.starts_at) from ${appointments} a where a.job_id = ${jobs.id} and a.cancelled_at is null and a.ends_at > now())`;
const neverVisited = sql`not exists (select 1 from ${appointments} a where a.job_id = ${jobs.id} and a.cancelled_at is null)`;
const jobRow = { id: jobs.id, number: jobs.number, title: jobs.title, status: jobs.status, customerId: jobs.customerId, customer: customers.name, completedAt: jobs.completedAt, nextVisit, createdAt: jobs.createdAt, estimatedMinutes: jobs.estimatedMinutes };

export const listJobs = (actor: Actor, view: JobView, q = "", page = 1) =>
  inModule(actor, "jobs.view", async (tx) => {
    const term = q.trim();
    const rows = await tx.select({ ...jobRow, total: sql<number>`count(*) over ()::int` }).from(jobs).innerJoin(customers, eq(customers.id, jobs.customerId))
      .where(and(
        view === "active" ? inArray(jobs.status, ["open", "in_progress"]) : view === "unscheduled" ? and(eq(jobs.status, "open"), neverVisited) : eq(jobs.status, view),
        term ? or(ilike(jobs.title, likeTerm(term)), ilike(customers.name, likeTerm(term)), /^#?\d{1,9}$/.test(term) ? eq(jobs.number, Number(term.replace("#", ""))) : undefined) : undefined,
      ))
      .orderBy(...(view === "completed" ? [desc(jobs.completedAt)] : view === "active" ? [sql`${nextVisit} asc nulls last`] : []), desc(jobs.number)).limit(JOB_PAGE).offset((page - 1) * JOB_PAGE);
    return { rows: rows.map((r) => ({ ...r, nextVisit: r.nextVisit ? new Date(r.nextVisit) : null })), total: rows[0]?.total ?? 0 };
  });

export const jobsOfCustomer = (actor: Actor, customerId: string) =>
  inModule(actor, "jobs.view", (tx) => tx.select(jobRow).from(jobs).innerJoin(customers, eq(customers.id, jobs.customerId)).where(eq(jobs.customerId, customerId)).orderBy(desc(jobs.number)).limit(50));

const finisher = alias(users, "finisher");
/** Null when it doesn't exist or isn't theirs to see. */
export const getJob = (actor: Actor, id: string) =>
  inModule(actor, "jobs.view", async (tx) => {
    const [row] = await tx.select({ job: jobs, customer: { id: customers.id, name: customers.name, phone: customers.phone, email: customers.email }, address: customerAddresses, finisher: finisher.name })
      .from(jobs).innerJoin(customers, eq(customers.id, jobs.customerId)).leftJoin(customerAddresses, eq(customerAddresses.id, jobs.addressId)).leftJoin(finisher, eq(finisher.id, jobs.completedBy))
      .where(eq(jobs.id, id));
    if (!row) return null;
    const contacts = await tx.select().from(customerContacts).where(eq(customerContacts.customerId, row.job.customerId)).orderBy(customerContacts.createdAt);
    const steps = await tx.select({ id: jobChecklistItems.id, label: jobChecklistItems.label, doneAt: jobChecklistItems.doneAt, doneBy: users.name }).from(jobChecklistItems).leftJoin(users, eq(users.id, jobChecklistItems.doneBy))
      .where(eq(jobChecklistItems.jobId, id)).orderBy(asc(jobChecklistItems.position), asc(jobChecklistItems.id));
    const time = await tx.select({ id: jobTime.id, userId: jobTime.userId, name: users.name, startedAt: jobTime.startedAt, endedAt: jobTime.endedAt }).from(jobTime).leftJoin(users, eq(users.id, jobTime.userId))
      .where(eq(jobTime.jobId, id)).orderBy(asc(jobTime.startedAt));
    return { ...row, contacts, steps, time };
  });
export type JobDetail = NonNullable<Awaited<ReturnType<typeof getJob>>>;

/** Minutes worked, counting clocks that are still running up to now. */
export const workedMinutes = (time: { startedAt: Date; endedAt: Date | null }[], now = new Date()) =>
  Math.round(time.reduce((n, t) => n + Math.max(0, (t.endedAt ?? now).getTime() - t.startedAt.getTime()), 0) / 60_000);

/** Where this person's clock is running, if it is. */
export const runningClock = (actor: Actor) =>
  inModule(actor, "jobs.view", async (tx) =>
    (await tx.select({ jobId: jobTime.jobId, title: jobs.title, startedAt: jobTime.startedAt }).from(jobTime).innerJoin(jobs, eq(jobs.id, jobTime.jobId)).where(and(eq(jobTime.userId, actor.userId), isNull(jobTime.endedAt))))[0] ?? null);
