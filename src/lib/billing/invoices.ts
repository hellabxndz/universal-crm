import "server-only";
import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import { z } from "zod";
import { CHECK_VIOLATION, pgErrorCode, schema, UNIQUE_VIOLATION, type Tx } from "@/db";
import { newToken } from "@/lib/crypto";
import { editableCustomer } from "@/lib/customers/service";
import { emailConfigured } from "@/lib/email";
import { UserError } from "@/lib/errors";
import { money, plusDays } from "@/lib/format";
import { amount, dateOnly, likeTerm, optionalText, text } from "@/lib/input";
import { inModule } from "@/lib/modules/config";
import type { BillingSettings } from "@/lib/modules/registry";
import { nextNumber, record, workspaceNow } from "@/lib/work/events";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { checkCatalog, deliver, DeliveryInput, DocumentInput, limitMail, price, publicUrl, recipientOf, type Delivery } from "./documents";
import { remaining, parseMoney } from "./math";

const { invoices, invoiceLines, invoiceInstallments, payments, customers, users, jobs, estimates, estimateLines } = schema;
export const INVOICE_PAGE = 50;

const Installment = z.object({ label: text("a name for every payment", 80), dueOn: dateOnly, amount: z.string() });
/** The last installment is whatever the earlier ones leave, so they always add up. */
export const InvoiceInput = DocumentInput.extend({ schedule: z.array(Installment).min(1, "Choose when it is due.").max(60, "Use at most 60 payments.") });

function plan(schedule: z.output<typeof Installment>[], total: number) {
  let left = total;
  const rows = schedule.map(({ amount, ...s }, i) => {
    const last = i === schedule.length - 1;
    const cents = last ? left : parseMoney(amount);
    if (cents === null || (schedule.length > 1 && cents <= 0)) throw new UserError(last ? "The payments add up to more than the total. Lower one of them." : `Enter an amount for "${s.label}".`);
    left -= cents;
    return { ...s, position: i, amountCents: cents };
  });
  for (let i = 1; i < rows.length; i++) if (rows[i]!.dueOn < rows[i - 1]!.dueOn) throw new UserError("Put the payments in order of their due dates.");
  return rows;
}

async function save(tx: Tx, actor: Actor, settings: BillingSettings, input: z.output<typeof InvoiceInput>, before?: typeof invoices.$inferSelect) {
  const { values, lines } = price(input, settings, before);
  const installments = plan(input.schedule, values.totalCents);
  await checkCatalog(tx, lines);
  const own = (invoiceId: string) => ({ tenantId: actor.tenantId, invoiceId });
  return {
    values: { ...values, title: input.title, billTo: input.recipient, notes: input.notes, terms: input.terms },
    children: async (invoiceId: string) => {
      await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, invoiceId));
      await tx.delete(invoiceInstallments).where(eq(invoiceInstallments.invoiceId, invoiceId));
      await tx.insert(invoiceLines).values(lines.map((l) => ({ ...own(invoiceId), ...l })));
      await tx.insert(invoiceInstallments).values(installments.map((i) => ({ ...own(invoiceId), ...i })));
    },
  };
}

export async function createInvoice(actor: Actor, customerId: string, raw: z.input<typeof InvoiceInput>, jobId?: string | null) {
  const input = InvoiceInput.parse(raw);
  return inModule(actor, "invoices.edit", async (tx, config) => {
    await editableCustomer(tx, customerId);
    if (jobId) {
      const [j] = await tx.select({ customerId: jobs.customerId }).from(jobs).where(eq(jobs.id, jobId));
      if (j?.customerId !== customerId) throw new UserError("That job belongs to a different customer.");
    }
    const { values, children } = await save(tx, actor, config.modules.billing.settings, input);
    const { currency } = await workspaceNow(tx);
    const [i] = await tx.insert(invoices).values({ tenantId: actor.tenantId, key: newToken(), customerId, jobId, currency, createdBy: actor.userId, ...values }).returning({ id: invoices.id });
    await children(i!.id);
    await writeAudit(tx, actor, "invoice.drafted", { entityType: "invoice", entityId: i!.id, details: { title: input.title } });
    return i!.id;
  });
}

/** A draft with exactly what the customer approved. A deposit becomes the first payment, due right away. */
export async function invoiceFromEstimate(actor: Actor, estimateId: string) {
  try {
    return await inModule(actor, "invoices.edit", async (tx, config) => {
      const [e] = await tx.select().from(estimates).where(eq(estimates.id, estimateId));
      if (!e) throw new UserError("That estimate doesn't exist any more.");
      if (e.status !== "approved") throw new UserError("The customer hasn't approved that estimate yet.");
      if (!e.customerId) throw new UserError("Mark the lead as won first, so there is a customer to bill.");
      const s = config.modules.billing.settings;
      const { today } = await workspaceNow(tx);
      const [j] = await tx.select({ id: jobs.id }).from(jobs).where(eq(jobs.estimateId, estimateId)).orderBy(jobs.number).limit(1);
      const { title, preparedFor, notes, currency, discountKind, discountValue, taxName, taxRate, subtotalCents, discountCents, taxCents, totalCents } = e;
      const [i] = await tx.insert(invoices).values({
        tenantId: actor.tenantId, key: newToken(), customerId: e.customerId, estimateId, jobId: j?.id, createdBy: actor.userId, title, billTo: preparedFor, notes, terms: s.invoiceTerms || null, currency,
        discountKind, discountValue, taxName, taxRate, subtotalCents, discountCents, taxCents, totalCents,
      }).returning({ id: invoices.id });
      const own = { tenantId: actor.tenantId, invoiceId: i!.id };
      const lines = await tx.select().from(estimateLines).where(eq(estimateLines.estimateId, estimateId)).orderBy(asc(estimateLines.position));
      await tx.insert(invoiceLines).values(lines.map((l) => ({ ...l, ...own, id: undefined, estimateId: undefined })));
      const due = plusDays(today, s.invoiceDays);
      const split = e.depositCents > 0 && e.depositCents < totalCents;
      await tx.insert(invoiceInstallments).values(split
        ? [{ ...own, position: 0, label: "Deposit", dueOn: today, amountCents: e.depositCents }, { ...own, position: 1, label: "Balance", dueOn: due, amountCents: totalCents - e.depositCents }]
        : [{ ...own, position: 0, label: "Full amount", dueOn: e.depositCents ? today : due, amountCents: totalCents }]);
      await writeAudit(tx, actor, "invoice.drafted", { entityType: "invoice", entityId: i!.id, details: { title, estimate: e.number } });
      return i!.id;
    });
  } catch (e) {
    if (pgErrorCode(e) === UNIQUE_VIOLATION) throw new UserError("That estimate already has an invoice.");
    throw e;
  }
}

async function lock(tx: Tx, id: string) {
  const [i] = await tx.select().from(invoices).where(eq(invoices.id, id)).for("update");
  if (!i) throw new UserError("That invoice doesn't exist any more.");
  return i;
}

export async function updateInvoice(actor: Actor, id: string, raw: z.input<typeof InvoiceInput>) {
  const input = InvoiceInput.parse(raw);
  await inModule(actor, "invoices.edit", async (tx, config) => {
    const before = await lock(tx, id);
    if (before.status !== "draft") throw new UserError("An issued invoice can't change. Void it and make a new one.");
    const { values, children } = await save(tx, actor, config.modules.billing.settings, input, before);
    await tx.update(invoices).set({ ...values, updatedAt: new Date() }).where(eq(invoices.id, id));
    await children(id);
    await writeAudit(tx, actor, "invoice.updated", { entityType: "invoice", entityId: id, details: { title: input.title } });
  });
}

export const deleteInvoice = (actor: Actor, id: string) =>
  inModule(actor, "invoices.edit", async (tx) => {
    const i = await lock(tx, id);
    if (i.status !== "draft") throw new UserError("An issued invoice can't be deleted. Void it instead.");
    await tx.delete(invoices).where(eq(invoices.id, id));
    await writeAudit(tx, actor, "invoice.deleted", { entityType: "invoice", entityId: id, details: { title: i.title } });
  });

const installmentsOf = (tx: Tx, id: string) => tx.select({ label: invoiceInstallments.label, dueOn: invoiceInstallments.dueOn, amountCents: invoiceInstallments.amountCents }).from(invoiceInstallments).where(eq(invoiceInstallments.invoiceId, id)).orderBy(asc(invoiceInstallments.position));

/** Issues a draft: it gets its number and can't change after that. For one already issued, sends the link again. */
export async function sendInvoice(actor: Actor, id: string, raw: z.input<typeof DeliveryInput>): Promise<Delivery> {
  const { email, message } = DeliveryInput.parse(raw);
  await limitMail(actor, email);
  const i = await inModule(actor, "invoices.edit", async (tx) => {
    const i = await lock(tx, id);
    if (i.status === "void") throw new UserError("This invoice was voided.");
    const now = await workspaceNow(tx);
    let number = i.number;
    if (i.status === "draft") {
      if (i.totalCents <= 0) throw new UserError("This invoice comes to nothing. Add a price before issuing it.");
      const first = (await installmentsOf(tx, id))[0]!;
      if (first.dueOn < now.today) throw new UserError("A due date on this invoice has passed. Edit it and choose a later one.");
      number = await nextNumber(tx, actor, "invoice");
      await tx.update(invoices).set({ status: "issued", number, issuedOn: now.today, issuedAt: new Date(), updatedAt: new Date() }).where(eq(invoices.id, id));
    }
    await record(tx, actor, { invoice: id }, i.status === "draft" ? "issued" : "resent", { number, title: i.title, total: i.totalCents, currency: i.currency, ...(email ? { to: email } : {}) });
    return { ...i, number, business: now.name, replyTo: now.email };
  });
  return deliver(actor, {
    to: email, message, url: await publicUrl(actor.tenantId, "i", i.key), from: i.business, replyTo: i.replyTo, id: `invoice-${id}`,
    subject: `Invoice ${i.number} from ${i.business}`, intro: `Your invoice for ${i.title} has ${money(i.totalCents - i.paidCents, i.currency)} left to pay. See it here:`,
  });
}

/** Asks for what is due. Sent by a person each time; automatic reminders come with automations in phase 5. */
export async function remindInvoice(actor: Actor, id: string, raw: z.input<typeof DeliveryInput>): Promise<Delivery> {
  const { email, message } = DeliveryInput.parse(raw);
  if (!email) throw new UserError("Enter the email to send the reminder to.");
  if (!emailConfigured()) throw new UserError("Email isn't connected yet. Copy the invoice's link and send it yourself.");
  await limitMail(actor, email);
  const i = await inModule(actor, "invoices.edit", async (tx) => {
    const i = await lock(tx, id);
    if (i.status !== "issued" || i.paidCents >= i.totalCents) throw new UserError("There is nothing left to pay on this invoice.");
    const now = await workspaceNow(tx);
    const next = remaining(await installmentsOf(tx, id), i.paidCents).filter((x) => x.openCents);
    const due = next.filter((x) => x.dueOn <= now.today);
    return { ...i, business: now.name, replyTo: now.email, ask: (due.length ? due : next.slice(0, 1)).reduce((n, x) => n + x.openCents, 0), dueOn: next[0]!.dueOn };
  });
  const sent = await deliver(actor, {
    to: email, message, url: await publicUrl(actor.tenantId, "i", i.key), from: i.business, replyTo: i.replyTo, id: `reminder-${id}`,
    subject: `Payment reminder: invoice ${i.number} from ${i.business}`, intro: `${money(i.ask, i.currency)} for ${i.title} is due ${i.dueOn}. See the invoice and how to pay here:`,
  });
  if (sent.emailed) {
    await inModule(actor, "invoices.edit", async (tx) => {
      await tx.update(invoices).set({ remindedAt: new Date() }).where(eq(invoices.id, id));
      await record(tx, actor, { invoice: id }, "reminded", { number: i.number, title: i.title, to: email });
    });
  }
  return sent;
}

export async function voidInvoice(actor: Actor, id: string, reason: string) {
  const why = text("why it is void", 1000).parse(reason);
  await inModule(actor, "invoices.edit", async (tx) => {
    const i = await lock(tx, id);
    if (i.status !== "issued") throw new UserError(i.status === "draft" ? "This is still a draft. Delete it instead." : "This invoice is already void.");
    if (i.paidCents > 0) throw new UserError("This invoice has payments. Refund them first.");
    await tx.update(invoices).set({ status: "void", voidReason: why, voidedAt: new Date(), updatedAt: new Date() }).where(eq(invoices.id, id));
    await record(tx, actor, { invoice: id }, "voided", { number: i.number, title: i.title, note: why });
  });
}

// -------------------------------------------------------------------------- payments

const PaymentInput = z.object({
  amount: amount("the amount received").refine((c) => c > 0, "Enter the amount received."),
  method: z.enum(["cash", "check", "card", "bank", "other"], "Choose how they paid."),
  receivedOn: dateOnly,
  reference: optionalText("the reference", 120),
});

/** Money received outside the app, entered by a person. The record says who. */
export async function recordPayment(actor: Actor, invoiceId: string, raw: z.input<typeof PaymentInput>) {
  const input = PaymentInput.parse(raw);
  try {
    await inModule(actor, "payments.record", async (tx) => {
      const [i] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId));
      if (!i) throw new UserError("That invoice doesn't exist any more.");
      if (i.status !== "issued") throw new UserError(i.status === "draft" ? "Issue the invoice first." : "This invoice was voided.");
      if (input.amount > i.totalCents - i.paidCents) throw new UserError(`That is more than the ${money(i.totalCents - i.paidCents, i.currency)} still to pay.`);
      if (input.receivedOn > (await workspaceNow(tx)).today) throw new UserError("That date is in the future.");
      await tx.insert(payments).values({ tenantId: actor.tenantId, invoiceId, amountCents: input.amount, method: input.method, receivedOn: input.receivedOn, reference: input.reference, recordedBy: actor.userId });
      await record(tx, actor, { invoice: invoiceId }, "paid", { number: i.number, title: i.title, amount: input.amount, currency: i.currency, method: input.method });
    });
  } catch (e) {
    if (pgErrorCode(e) === CHECK_VIOLATION) throw new UserError("Someone else just recorded a payment, and this one is now more than is left to pay. Reload the page.");
    throw e;
  }
}

/** For money given back, or a payment entered by mistake. Online payments are refunded where they were taken. */
export async function refundPayment(actor: Actor, paymentId: string, raw: { amount: string; note: string }) {
  const input = z.object({ amount: amount("the amount refunded").refine((c) => c > 0, "Enter the amount refunded."), note: text("why", 1000) }).parse(raw);
  await inModule(actor, "payments.refund", async (tx) => {
    const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId));
    if (!p) throw new UserError("That payment doesn't exist.");
    if (p.provider) throw new UserError("Refund online payments in Stripe. It shows here once Stripe confirms it.");
    if (input.amount > p.amountCents - p.refundedCents) throw new UserError("That is more than is left of this payment.");
    // The amount is checked again by the update itself, so two refunds at once can't both go through.
    const done = await tx.update(payments).set({ refundedCents: p.refundedCents + input.amount, refundNote: input.note }).where(and(eq(payments.id, paymentId), eq(payments.refundedCents, p.refundedCents))).returning({ id: payments.id });
    if (!done.length) throw new UserError("Someone else just changed this payment. Reload the page.");
    const [i] = await tx.select({ number: invoices.number, title: invoices.title, currency: invoices.currency }).from(invoices).where(eq(invoices.id, p.invoiceId));
    await record(tx, actor, { invoice: p.invoiceId }, "refunded", { ...i, amount: input.amount, note: input.note });
  });
}

// --------------------------------------------------------------------------- reading

const today = sql`(now() at time zone (select s.timezone from ${schema.tenantSettings} s))::date`;
/** The date the next unpaid installment falls due: the first one that payments so far don't cover. */
export const nextDue = sql<string | null>`(select min(c.due_on)::text from (select n.due_on, sum(n.amount_cents) over (order by n.position) as upto from ${invoiceInstallments} n where n.invoice_id = "invoices"."id") c where c.upto > "invoices"."paid_cents")`;
const isOpen = sql`("invoices"."status" = 'issued' and "invoices"."paid_cents" < "invoices"."total_cents")`;
export const isOverdue = sql<boolean>`(${isOpen} and ${nextDue}::date < ${today})`;

export const INVOICE_VIEWS = ["all", "draft", "unpaid", "overdue", "paid", "void"] as const;
export type InvoiceView = (typeof INVOICE_VIEWS)[number];
const row = {
  id: invoices.id, number: invoices.number, title: invoices.title, status: invoices.status, totalCents: invoices.totalCents, paidCents: invoices.paidCents, currency: invoices.currency, issuedOn: invoices.issuedOn,
  customerId: invoices.customerId, customer: customers.name, nextDue, overdue: isOverdue,
};
export type InvoiceRow = Awaited<ReturnType<typeof invoicesOf>>[number];
const shows = (v: InvoiceView) => ({
  all: undefined, draft: eq(invoices.status, "draft"), unpaid: isOpen, overdue: isOverdue, void: eq(invoices.status, "void"),
  paid: sql`("invoices"."status" = 'issued' and "invoices"."paid_cents" >= "invoices"."total_cents")`,
})[v];

export const listInvoices = (actor: Actor, view: InvoiceView, q = "", page = 1) =>
  inModule(actor, "invoices.view", async (tx) => {
    const term = q.trim();
    const rows = await tx.select({ ...row, total: sql<number>`count(*) over ()::int` }).from(invoices).innerJoin(customers, eq(customers.id, invoices.customerId))
      .where(and(shows(view), term ? or(ilike(invoices.title, likeTerm(term)), ilike(customers.name, likeTerm(term)), /^#?\d{1,9}$/.test(term) ? eq(invoices.number, Number(term.replace("#", ""))) : undefined) : undefined))
      .orderBy(...(view === "overdue" || view === "unpaid" ? [asc(nextDue)] : []), sql`${invoices.number} desc nulls first`, desc(invoices.createdAt)).limit(INVOICE_PAGE).offset((page - 1) * INVOICE_PAGE);
    return { rows, total: rows[0]?.total ?? 0 };
  });

export const invoicesOf = (actor: Actor, of: { customerId: string } | { jobId: string }) =>
  inModule(actor, "invoices.view", (tx) =>
    tx.select(row).from(invoices).innerJoin(customers, eq(customers.id, invoices.customerId)).where("customerId" in of ? eq(invoices.customerId, of.customerId) : eq(invoices.jobId, of.jobId)).orderBy(desc(invoices.createdAt)).limit(50));

/** What a customer owes on issued invoices, and how much of it is late. Every invoice counts, however many there are. */
export const balanceOf = (actor: Actor, customerId: string) =>
  inModule(actor, "invoices.view", async (tx) =>
    (await tx.select({
      owed: sql<number>`coalesce(sum(${invoices.totalCents} - ${invoices.paidCents}), 0)::float8`,
      late: sql<number>`coalesce(sum(greatest(0, (select coalesce(sum(n.amount_cents), 0) from ${invoiceInstallments} n where n.invoice_id = "invoices"."id" and n.due_on < ${today}) - "invoices"."paid_cents")), 0)::float8`,
    }).from(invoices).where(and(eq(invoices.customerId, customerId), isOpen)))[0]!);

export const overdueCount = (actor: Actor) => inModule(actor, "invoices.view", (tx) => tx.$count(invoices, isOverdue));

export const getInvoice = (actor: Actor, id: string) =>
  inModule(actor, "invoices.view", async (tx) => {
    const [r] = await tx.select({ invoice: invoices, customer: customers.name, email: customers.email, estimateNumber: estimates.number, jobNumber: jobs.number, overdue: isOverdue, today: sql<string>`${today}::text` })
      .from(invoices).innerJoin(customers, eq(customers.id, invoices.customerId)).leftJoin(estimates, eq(estimates.id, invoices.estimateId)).leftJoin(jobs, eq(jobs.id, invoices.jobId)).where(eq(invoices.id, id));
    if (!r) return null;
    const lines = await tx.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, id)).orderBy(asc(invoiceLines.position));
    const paid = await tx.select({ payment: payments, by: users.name }).from(payments).leftJoin(users, eq(users.id, payments.recordedBy)).where(eq(payments.invoiceId, id)).orderBy(asc(payments.receivedOn), asc(payments.createdAt));
    return { ...r, lines, installments: remaining(await installmentsOf(tx, id), r.invoice.paidCents), payments: paid.map((p) => ({ ...p.payment, by: p.by })), url: await publicUrl(actor.tenantId, "i", r.invoice.key) };
  });

export const invoiceDefaults = (actor: Actor, who: { customerId?: string; jobId?: string }) =>
  inModule(actor, "invoices.edit", async (tx, config) => {
    const s = config.modules.billing.settings;
    const [j] = who.jobId ? await tx.select({ customerId: jobs.customerId, title: jobs.title, number: jobs.number }).from(jobs).where(eq(jobs.id, who.jobId)) : [];
    const customerId = j?.customerId ?? who.customerId;
    const to = await recipientOf(tx, { customerId });
    if (!to) return null;
    return { to, customerId: customerId!, title: j?.title ?? "", terms: s.invoiceTerms, dueOn: plusDays((await workspaceNow(tx)).today, s.invoiceDays) };
  });
