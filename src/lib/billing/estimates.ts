import "server-only";
import { and, asc, desc, eq, ilike, isNotNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Tx } from "@/db";
import { newToken } from "@/lib/crypto";
import { editableCustomer } from "@/lib/customers/service";
import { UserError } from "@/lib/errors";
import { money } from "@/lib/format";
import { dateOnly, likeTerm, optionalText, text } from "@/lib/input";
import { inModule } from "@/lib/modules/config";
import type { BillingSettings } from "@/lib/modules/registry";
import { nextNumber, record, workspaceNow } from "@/lib/work/events";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { checkCatalog, deliver, DeliveryInput, DocumentInput, limitMail, price, publicUrl, recipientOf, ShareInput, type Delivery } from "./documents";
import { share } from "./math";

const { estimates, estimateLines, customers, leads, users, jobs, invoices } = schema;
export const ESTIMATE_PAGE = 50;

export const EstimateInput = DocumentInput.extend({ validUntil: dateOnly, deposit: ShareInput });
export type EstimateFor = { customerId: string; leadId?: string | null } | { leadId: string; customerId?: null };

async function build(tx: Tx, settings: BillingSettings, input: z.output<typeof EstimateInput>, before?: typeof estimates.$inferSelect) {
  const { values, lines } = price(input, settings, before);
  if (input.deposit?.kind === "amount" && input.deposit.value > values.totalCents) throw new UserError("The deposit is more than the total.");
  await checkCatalog(tx, lines);
  return {
    lines,
    values: {
      ...values, title: input.title, preparedFor: input.recipient, notes: input.notes, terms: input.terms, validUntil: input.validUntil,
      depositKind: input.deposit?.kind ?? null, depositValue: input.deposit?.value ?? null, depositCents: share(input.deposit, values.totalCents),
    },
  };
}

export async function createEstimate(actor: Actor, who: EstimateFor, raw: z.input<typeof EstimateInput>) {
  const input = EstimateInput.parse(raw);
  return inModule(actor, "estimates.edit", async (tx, config) => {
    let customerId = who.customerId ?? null;
    if (who.leadId) {
      const [l] = await tx.select({ customerId: leads.customerId }).from(leads).where(eq(leads.id, who.leadId));
      if (!l) throw new UserError("That lead doesn't exist any more.");
      customerId = l.customerId;
    } else if (customerId) await editableCustomer(tx, customerId);
    const { values, lines } = await build(tx, config.modules.billing.settings, input);
    const { currency } = await workspaceNow(tx);
    const number = await nextNumber(tx, actor, "estimate");
    const [e] = await tx.insert(estimates).values({ tenantId: actor.tenantId, number, key: newToken(), customerId, leadId: who.leadId, currency, createdBy: actor.userId, ...values }).returning({ id: estimates.id });
    await tx.insert(estimateLines).values(lines.map((l) => ({ tenantId: actor.tenantId, estimateId: e!.id, ...l })));
    await record(tx, actor, { estimate: e!.id }, "created", { number, title: input.title });
    return e!.id;
  });
}

async function lock(tx: Tx, id: string) {
  const [e] = await tx.select().from(estimates).where(eq(estimates.id, id)).for("update");
  if (!e) throw new UserError("That estimate doesn't exist any more.");
  return e;
}
const notApproved = (e: { status: string }) => {
  if (e.status === "approved") throw new UserError("The customer approved this estimate, so it can't change. Copy it to make a new one.");
};

/**
 * An estimate the customer already has can still change until they approve it. Their link then shows the new
 * version, and approving the one they had open before is refused. A declined one becomes a draft again.
 */
export async function updateEstimate(actor: Actor, id: string, raw: z.input<typeof EstimateInput>) {
  const input = EstimateInput.parse(raw);
  await inModule(actor, "estimates.edit", async (tx, config) => {
    const before = await lock(tx, id);
    notApproved(before);
    const { values, lines } = await build(tx, config.modules.billing.settings, input, before);
    const again = before.status === "declined" ? { status: "draft" as const, decidedAt: null, decidedVia: null, decidedBy: null, declineReason: null, signerName: null, signerIp: null, signerAgent: null } : {};
    await tx.update(estimates).set({ ...values, ...again, revision: before.revision + 1, updatedAt: new Date() }).where(eq(estimates.id, id));
    await tx.delete(estimateLines).where(eq(estimateLines.estimateId, id));
    await tx.insert(estimateLines).values(lines.map((l) => ({ tenantId: actor.tenantId, estimateId: id, ...l })));
    const details = { number: before.number, title: input.title };
    if (before.status === "sent") await record(tx, actor, { estimate: id }, "revised", { ...details, total: values.totalCents, currency: before.currency });
    else await writeAudit(tx, actor, "estimate.updated", { entityType: "estimate", entityId: id, details });
  });
}

/** The customer can open it from now on. Sending again only repeats the message. */
export async function sendEstimate(actor: Actor, id: string, raw: z.input<typeof DeliveryInput>): Promise<Delivery> {
  const { email, message } = DeliveryInput.parse(raw);
  await limitMail(actor, email);
  const e = await inModule(actor, "estimates.edit", async (tx) => {
    const e = await lock(tx, id);
    if (e.status === "approved" || e.status === "declined") throw new UserError(`This estimate was already ${e.status}.`);
    const now = await workspaceNow(tx);
    if (e.validUntil < now.today) throw new UserError("The date it's valid until has passed. Edit the estimate and choose a later one.");
    await tx.update(estimates).set({ status: "sent", sentAt: e.sentAt ?? new Date(), updatedAt: new Date() }).where(eq(estimates.id, id));
    await record(tx, actor, { estimate: id }, "sent", { number: e.number, title: e.title, total: e.totalCents, currency: e.currency, ...(email ? { to: email } : {}) });
    return { ...e, business: now.name, replyTo: now.email };
  });
  return deliver(actor, {
    to: email, message, url: await publicUrl(actor.tenantId, "e", e.key), from: e.business, replyTo: e.replyTo, id: `estimate-${id}-${e.revision}`,
    subject: `Estimate ${e.number} from ${e.business}: ${e.title}`, intro: `Your estimate comes to ${money(e.totalCents, e.currency)}. Read it and approve it here:`,
  });
}

const DecisionInput = z.object({ name: text("the name of the person who decided", 160), note: optionalText("the reason", 1000) });
/** For an answer given by phone or in person. The record shows that staff entered it. */
export async function decideEstimate(actor: Actor, id: string, approve: boolean, raw: z.input<typeof DecisionInput>) {
  const input = DecisionInput.parse(raw);
  await inModule(actor, "estimates.edit", async (tx) => {
    const e = await lock(tx, id);
    if (e.status !== "sent") throw new UserError(e.status === "draft" ? "Send the estimate first." : `This estimate was already ${e.status}.`);
    await tx.update(estimates).set({ status: approve ? "approved" : "declined", decidedAt: new Date(), decidedVia: "staff", decidedBy: actor.userId, signerName: input.name, declineReason: approve ? null : input.note, updatedAt: new Date() }).where(eq(estimates.id, id));
    await record(tx, actor, { estimate: id }, approve ? "approved" : "declined", { number: e.number, title: e.title, by: input.name, staff: true, ...(input.note ? { note: input.note } : {}) });
  });
}

export const copyEstimate = (actor: Actor, id: string) =>
  inModule(actor, "estimates.edit", async (tx, config) => {
    const [e] = await tx.select().from(estimates).where(eq(estimates.id, id));
    if (!e) throw new UserError("That estimate doesn't exist any more.");
    const lines = await tx.select().from(estimateLines).where(eq(estimateLines.estimateId, id)).orderBy(asc(estimateLines.position));
    const number = await nextNumber(tx, actor, "estimate");
    const { customerId, leadId, title, preparedFor, notes, terms, currency, discountKind, discountValue, taxName, taxRate, depositKind, depositValue, subtotalCents, discountCents, taxCents, totalCents, depositCents } = e;
    const validUntil = sql`(now() at time zone (select s.timezone from tenant_settings s))::date + ${config.modules.billing.settings.estimateDays}::int`;
    const [n] = await tx.insert(estimates).values({
      tenantId: actor.tenantId, number, key: newToken(), createdBy: actor.userId, validUntil, customerId, leadId, title, preparedFor, notes, terms, currency,
      discountKind, discountValue, taxName, taxRate, depositKind, depositValue, subtotalCents, discountCents, taxCents, totalCents, depositCents,
    }).returning({ id: estimates.id });
    await tx.insert(estimateLines).values(lines.map((l) => ({ ...l, id: undefined, estimateId: n!.id })));
    await record(tx, actor, { estimate: n!.id }, "created", { number, title, copy: e.number });
    return n!.id;
  });

export const deleteEstimate = (actor: Actor, id: string) =>
  inModule(actor, "estimates.edit", async (tx) => {
    const e = await lock(tx, id);
    if (e.status !== "draft" || e.sentAt) throw new UserError("The customer has seen this estimate, so it stays on their record.");
    await tx.delete(estimates).where(eq(estimates.id, id));
    await writeAudit(tx, actor, "estimate.deleted", { entityType: "estimate", entityId: id, details: { number: e.number, title: e.title } });
  });

// --------------------------------------------------------------------------- reading

export const ESTIMATE_VIEWS = ["all", "draft", "sent", "approved", "declined"] as const;
export type EstimateView = (typeof ESTIMATE_VIEWS)[number];
const today = sql`(now() at time zone (select s.timezone from ${schema.tenantSettings} s))::date`;
const row = {
  id: estimates.id, number: estimates.number, title: estimates.title, status: estimates.status, totalCents: estimates.totalCents, currency: estimates.currency, sentAt: estimates.sentAt, decidedAt: estimates.decidedAt, createdAt: estimates.createdAt,
  validUntil: estimates.validUntil, expired: sql<boolean>`${estimates.status} = 'sent' and ${estimates.validUntil} < ${today}`, who: sql<string>`coalesce(${customers.name}, ${leads.name})`, customerId: estimates.customerId, leadId: estimates.leadId,
};
export type EstimateRow = Awaited<ReturnType<typeof estimatesOf>>[number];

export const listEstimates = (actor: Actor, view: EstimateView, q = "", page = 1) =>
  inModule(actor, "estimates.view", async (tx) => {
    const term = q.trim();
    const rows = await tx.select({ ...row, total: sql<number>`count(*) over ()::int` }).from(estimates).leftJoin(customers, eq(customers.id, estimates.customerId)).leftJoin(leads, eq(leads.id, estimates.leadId))
      .where(and(
        view === "all" ? undefined : eq(estimates.status, view),
        term ? or(ilike(estimates.title, likeTerm(term)), ilike(customers.name, likeTerm(term)), ilike(leads.name, likeTerm(term)), /^#?\d{1,9}$/.test(term) ? eq(estimates.number, Number(term.replace("#", ""))) : undefined) : undefined,
      )).orderBy(...(view === "sent" ? [asc(estimates.sentAt)] : []), desc(estimates.number)).limit(ESTIMATE_PAGE).offset((page - 1) * ESTIMATE_PAGE);
    return { rows, total: rows[0]?.total ?? 0 };
  });

export const estimatesOf = (actor: Actor, of: { customerId: string } | { leadId: string }) =>
  inModule(actor, "estimates.view", (tx) =>
    tx.select(row).from(estimates).leftJoin(customers, eq(customers.id, estimates.customerId)).leftJoin(leads, eq(leads.id, estimates.leadId))
      .where("customerId" in of ? eq(estimates.customerId, of.customerId) : eq(estimates.leadId, of.leadId)).orderBy(desc(estimates.number)).limit(50));

const decider = alias(users, "decider");
export const getEstimate = (actor: Actor, id: string) =>
  inModule(actor, "estimates.view", async (tx) => {
    const [r] = await tx.select({ estimate: estimates, customer: customers.name, lead: leads.name, decider: decider.name, email: sql<string | null>`coalesce(${customers.email}, ${leads.email})`, expired: row.expired })
      .from(estimates).leftJoin(customers, eq(customers.id, estimates.customerId)).leftJoin(leads, eq(leads.id, estimates.leadId)).leftJoin(decider, eq(decider.id, estimates.decidedBy)).where(eq(estimates.id, id));
    if (!r) return null;
    const lines = await tx.select().from(estimateLines).where(eq(estimateLines.estimateId, id)).orderBy(asc(estimateLines.position));
    const work = await tx.select({ id: jobs.id, number: jobs.number, title: jobs.title }).from(jobs).where(eq(jobs.estimateId, id)).orderBy(jobs.number);
    const [bill] = await tx.select({ id: invoices.id, number: invoices.number }).from(invoices).where(and(eq(invoices.estimateId, id), sql`${invoices.status} <> 'void'`));
    return { ...r, lines, jobs: work, invoice: bill ?? null, url: await publicUrl(actor.tenantId, "e", r.estimate.key) };
  });

/** What a new estimate starts from. */
export const estimateDefaults = (actor: Actor, who: { customerId?: string; leadId?: string }) =>
  inModule(actor, "estimates.edit", async (tx, config) => {
    const s = config.modules.billing.settings;
    const [l] = who.leadId ? await tx.select({ customerId: leads.customerId, summary: leads.summary, name: leads.name }).from(leads).where(eq(leads.id, who.leadId)) : [];
    const to = await recipientOf(tx, { customerId: who.customerId ?? l?.customerId, leadId: who.leadId });
    const [d] = await tx.execute<{ d: string }>(sql`select (${today} + ${s.estimateDays}::int)::text as d`);
    return to && { to, title: l?.summary ?? "", validUntil: d!.d, terms: s.estimateTerms };
  });

/** Approved work nobody has turned into a job or an invoice yet. */
export const approvedWaiting = (actor: Actor) =>
  inModule(actor, "estimates.edit", async (tx) => tx.$count(estimates, and(eq(estimates.status, "approved"), isNotNull(estimates.decidedAt),
    sql`not exists (select 1 from ${jobs} j where j.estimate_id = "estimates"."id") and not exists (select 1 from ${invoices} i where i.estimate_id = "estimates"."id" and i.status <> 'void')`)));
