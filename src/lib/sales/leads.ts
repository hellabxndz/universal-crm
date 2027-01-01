import "server-only";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Tx } from "@/db";
import type { LeadStatus } from "@/db/schema";
import { findMatches, type Match } from "@/lib/customers/duplicates";
import { editableCustomer, insertCustomer } from "@/lib/customers/service";
import { UserError } from "@/lib/errors";
import { likeTerm, optionalEmail, optionalId, optionalMoney, optionalPhone, optionalText, text } from "@/lib/input";
import { inModule, inPipeline } from "@/lib/modules/config";
import { labelOf, offered, type Option, type SalesSettings } from "@/lib/modules/registry";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { assignee } from "@/lib/workspace/people";

const { leads, leadEvents, leadForms, customers, users, tenantSettings, followUps } = schema;
export const BOARD_LIMIT = 500;
export const LEAD_PAGE = 50;

export const LeadInput = z.object({
  name: text("a name", 160),
  email: optionalEmail,
  phone: optionalPhone,
  address: optionalText("the address", 400),
  summary: optionalText("what they need", 160),
  details: optionalText("the details", 5000),
  source: z.string().min(1, "Choose where this lead came from."),
  value: optionalMoney,
  assignedTo: optionalId,
  referredById: optionalId,
  customerId: optionalId,
});

const assigned = alias(users, "assigned");
const nextDue = sql<string | null>`(select min(f.due_on)::text from ${followUps} f where f.lead_id = ${leads.id} and f.completed_at is null)`;

export type LeadFilter = { q?: string; assignedTo?: string; source?: string };
export type LeadCard = Awaited<ReturnType<typeof listOpenLeads>>[number];

function filtered(f: LeadFilter) {
  const q = f.q?.trim();
  const digits = q && !/[a-z@]/i.test(q) ? q.replace(/\D/g, "") : "";
  return and(
    q ? or(...[leads.name, leads.email, leads.summary, leads.details, leads.address].map((c) => ilike(c, likeTerm(q))), digits.length >= 3 ? ilike(leads.phoneKey, likeTerm(digits)) : undefined) : undefined,
    f.assignedTo === "none" ? sql`${leads.assignedTo} is null` : f.assignedTo ? eq(leads.assignedTo, f.assignedTo) : undefined,
    f.source ? eq(leads.source, f.source) : undefined,
  );
}
const cardFields = {
  id: leads.id, name: leads.name, summary: leads.summary, stage: leads.stage, status: leads.status, source: leads.source, valueCents: leads.valueCents, currency: leads.currency,
  assignedTo: leads.assignedTo, assignee: assigned.name, stageChangedAt: leads.stageChangedAt, createdAt: leads.createdAt, closedAt: leads.closedAt, lostReason: leads.lostReason, nextDue,
};

/** Everything still in play. Newest first, up to BOARD_LIMIT. */
export const listOpenLeads = (actor: Actor, f: LeadFilter = {}) =>
  inModule(actor, "leads.view", (tx) =>
    tx.select(cardFields).from(leads).leftJoin(assigned, eq(assigned.id, leads.assignedTo)).where(and(eq(leads.status, "open"), filtered(f))).orderBy(desc(leads.createdAt), leads.id).limit(BOARD_LIMIT));

export const listClosedLeads = (actor: Actor, status: Exclude<LeadStatus, "open">, f: LeadFilter = {}, page = 1) =>
  inModule(actor, "leads.view", async (tx) => {
    const rows = await tx.select({ ...cardFields, total: sql<number>`count(*) over ()::int` }).from(leads).leftJoin(assigned, eq(assigned.id, leads.assignedTo))
      .where(and(eq(leads.status, status), filtered(f))).orderBy(desc(leads.closedAt), leads.id).limit(LEAD_PAGE).offset((page - 1) * LEAD_PAGE);
    return { rows, total: rows[0]?.total ?? 0 };
  });

export const leadsOfCustomer = (actor: Actor, customerId: string) =>
  inModule(actor, "leads.view", async (tx) => ({
    own: await tx.select(cardFields).from(leads).leftJoin(assigned, eq(assigned.id, leads.assignedTo)).where(eq(leads.customerId, customerId)).orderBy(desc(leads.createdAt)).limit(50),
    referred: (await tx.select({ n: sql<number>`count(*)::int`, won: sql<number>`count(*) filter (where ${leads.status} = 'won')::int` }).from(leads).where(eq(leads.referredById, customerId)))[0]!,
  }));

const referrer = alias(customers, "referrer");
/** With existing customers it might belong to, unless it is already linked to one. */
export const getLead = (actor: Actor, id: string) =>
  inModule(actor, "leads.view", async (tx) => {
    const [row] = await tx
      .select({ lead: leads, assignee: assigned.name, customerName: customers.name, referrerName: referrer.name, formName: leadForms.name })
      .from(leads)
      .leftJoin(assigned, eq(assigned.id, leads.assignedTo)).leftJoin(customers, eq(customers.id, leads.customerId))
      .leftJoin(referrer, eq(referrer.id, leads.referredById)).leftJoin(leadForms, eq(leadForms.id, leads.formId))
      .where(eq(leads.id, id));
    return row ? { ...row, matches: row.lead.customerId ? [] : await findMatches(tx, row.lead) } : null;
  });

/** Locked, so two people acting on the same lead at once take turns. */
async function lockLead(tx: Tx, id: string, mustBe?: LeadStatus) {
  const [l] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
  if (!l) throw new UserError("That lead doesn't exist any more.");
  if (mustBe && l.status !== mustBe) throw new UserError(l.status === "open" ? "This lead is still open." : `This lead is already marked ${l.status}. Reopen it first.`);
  return l;
}
const event = (tx: Tx, actor: Actor, leadId: string, kind: (typeof leadEvents.$inferInsert)["kind"], details: Record<string, string> = {}) =>
  tx.insert(leadEvents).values({ tenantId: actor.tenantId, leadId, kind, details, actorUserId: actor.userId });
const audit = (tx: Tx, actor: Actor, action: string, id: string, details: Record<string, unknown>) => writeAudit(tx, actor, `lead.${action}`, { entityType: "lead", entityId: id, details });

/** Checks what the input refers to. A value that was already on the lead stays allowed. */
async function resolve(tx: Tx, sales: SalesSettings, input: z.output<typeof LeadInput>, before?: typeof leads.$inferSelect) {
  if (input.source !== before?.source && !offered(sales.sources).some((s) => s.key === input.source)) throw new UserError("Choose where this lead came from.");
  const who = input.assignedTo !== before?.assignedTo ? await assignee(tx, input.assignedTo, "leads.view") : null;
  if (input.referredById && input.referredById !== before?.referredById) await editableCustomer(tx, input.referredById);
  if (input.customerId && input.customerId !== before?.customerId) await editableCustomer(tx, input.customerId);
  const { value, ...rest } = input;
  return { values: { ...rest, valueCents: value }, who };
}

export async function createLead(actor: Actor, raw: z.input<typeof LeadInput> & { stage?: string }) {
  const input = LeadInput.parse(raw);
  return inPipeline(actor, "leads.edit", async (tx, sales) => {
    const stage = raw.stage ? sales.stages.find((s) => s.key === raw.stage) : sales.stages[0];
    if (!stage) throw new UserError("That stage was removed. Reload the page.");
    const { values } = await resolve(tx, sales, input);
    const [s] = await tx.select({ currency: tenantSettings.currency }).from(tenantSettings);
    const [row] = await tx.insert(leads).values({ tenantId: actor.tenantId, createdBy: actor.userId, currency: s!.currency, stage: stage.key, ...values }).returning({ id: leads.id });
    await event(tx, actor, row!.id, "created", { stage: stage.name });
    await audit(tx, actor, "created", row!.id, { name: input.name });
    return row!.id;
  });
}

export async function updateLead(actor: Actor, id: string, raw: z.input<typeof LeadInput>) {
  const input = LeadInput.parse(raw);
  await inModule(actor, "leads.edit", async (tx, config) => {
    const before = await lockLead(tx, id);
    if (before.status === "won" && !input.customerId) input.customerId = before.customerId;
    const { values, who } = await resolve(tx, config.modules.sales.settings, input, before);
    await tx.update(leads).set({ ...values, updatedAt: new Date() }).where(eq(leads.id, id));
    if (before.assignedTo !== input.assignedTo) await event(tx, actor, id, "assigned", who ? { to: who } : {});
    await audit(tx, actor, "updated", id, { name: input.name });
  });
}

export const moveLead = (actor: Actor, id: string, stageKey: string) =>
  inPipeline(actor, "leads.edit", async (tx, sales) => {
    const stage = sales.stages.find((s) => s.key === stageKey);
    if (!stage) throw new UserError("That stage was removed. Reload the page.");
    const before = await lockLead(tx, id, "open");
    if (before.stage === stage.key) return;
    await tx.update(leads).set({ stage: stage.key, stageChangedAt: new Date(), updatedAt: new Date() }).where(eq(leads.id, id));
    await event(tx, actor, id, "stage", { from: labelOf(sales.stages, before.stage), to: stage.name });
    await audit(tx, actor, "moved", id, { name: before.name, to: stage.name });
  });

/** The lead may know a phone or email the customer's record is missing. What is already there is never replaced. */
const fillBlanks = (tx: Tx, customerId: string, lead: { email: string | null; phone: string | null }) =>
  tx.update(customers).set({ email: sql`coalesce(${customers.email}, ${lead.email})`, phone: sql`coalesce(${customers.phone}, ${lead.phone})`, updatedAt: new Date() }).where(eq(customers.id, customerId));

export const linkLead = (actor: Actor, id: string, customerId: string) =>
  inModule(actor, "leads.edit", async (tx) => {
    const before = await lockLead(tx, id);
    const c = await editableCustomer(tx, customerId);
    await tx.update(leads).set({ customerId, updatedAt: new Date() }).where(eq(leads.id, id));
    await fillBlanks(tx, customerId, before);
    await audit(tx, actor, "linked", id, { name: before.name, customer: c.name });
  });

/**
 * A won lead always belongs to a customer: the one it is linked to, the one given, or a new record made
 * from its details. If it looks like an existing customer, nothing is saved until the person chooses.
 */
export const winLead = (actor: Actor, id: string, choice: { customerId?: string | null; createNew?: boolean } = {}): Promise<{ customerId: string } | { matches: Match[] }> =>
  inModule(actor, "leads.edit", async (tx) => {
    const lead = await lockLead(tx, id, "open");
    let customerId = lead.customerId;
    if (!customerId && choice.customerId) {
      customerId = (await editableCustomer(tx, choice.customerId)).id;
      await fillBlanks(tx, customerId, lead);
    }
    if (!customerId && !choice.createNew) {
      const matches = await findMatches(tx, lead);
      if (matches.length) return { matches };
    }
    if (!customerId) {
      customerId = await insertCustomer(tx, actor, { kind: "person", name: lead.name, email: lead.email, phone: lead.phone, tags: [] });
      if (lead.address) await tx.insert(schema.customerAddresses).values({ tenantId: actor.tenantId, customerId, line1: lead.address.slice(0, 200) });
    }
    await tx.update(leads).set({ status: "won", customerId, closedAt: new Date(), updatedAt: new Date() }).where(eq(leads.id, id));
    await event(tx, actor, id, "won");
    await audit(tx, actor, "won", id, { name: lead.name });
    return { customerId };
  });

const LostInput = z.object({ reason: z.string(), note: optionalText("the note", 1000) });
export async function loseLead(actor: Actor, id: string, raw: z.input<typeof LostInput>) {
  const input = LostInput.parse(raw);
  await inModule(actor, "leads.edit", async (tx, config) => {
    const reason = offered(config.modules.sales.settings.lostReasons).find((r) => r.key === input.reason);
    if (!reason) throw new UserError("Choose why the lead was lost.");
    const lead = await lockLead(tx, id, "open");
    await tx.update(leads).set({ status: "lost", lostReason: reason.key, lostNote: input.note, closedAt: new Date(), updatedAt: new Date() }).where(eq(leads.id, id));
    await event(tx, actor, id, "lost", { reason: reason.name, ...(input.note ? { note: input.note } : {}) });
    await audit(tx, actor, "lost", id, { name: lead.name, reason: reason.name });
  });
}

/** Back to the stage it was closed from, or the first one if that stage no longer exists. */
export const reopenLead = (actor: Actor, id: string) =>
  inPipeline(actor, "leads.edit", async (tx, sales) => {
    const lead = await lockLead(tx, id);
    if (lead.status === "open") return;
    const stage = sales.stages.find((s) => s.key === lead.stage) ?? sales.stages[0]!;
    await tx.update(leads).set({ status: "open", stage: stage.key, stageChangedAt: new Date(), closedAt: null, lostReason: null, lostNote: null, updatedAt: new Date() }).where(eq(leads.id, id));
    await event(tx, actor, id, "reopened", { stage: stage.name });
    await audit(tx, actor, "reopened", id, { name: lead.name });
  });

export const deleteLead = (actor: Actor, id: string) =>
  inModule(actor, "leads.delete", async (tx) => {
    const lead = await lockLead(tx, id);
    await tx.delete(leads).where(eq(leads.id, id));
    await audit(tx, actor, "deleted", id, { name: lead.name });
  });

// ---------------------------------------------------------------------------- report

export type ReportRow = { key: string | null; name: string; created: number; won: number; lost: number; wonCents: number };

/**
 * Results between two dates in the workspace's time zone, both included. "New" counts leads created in the
 * period; "won" and "lost" count leads closed in it. Conversion is won / (won + lost).
 */
export const salesReport = (actor: Actor, from: string, to: string) =>
  inModule(actor, "leads.view", async (tx, config) => {
    const { sources, lostReasons } = config.modules.sales.settings;
    const range = (col: string) => sql`(${sql.raw(col)} >= (${from}::date)::timestamp at time zone s.timezone and ${sql.raw(col)} < (${to}::date + 1)::timestamp at time zone s.timezone)`;
    const totals = sql`count(*) filter (where ${range("l.created_at")})::int as created,
      count(*) filter (where l.status = 'won' and ${range("l.closed_at")})::int as won,
      count(*) filter (where l.status = 'lost' and ${range("l.closed_at")})::int as lost,
      coalesce(sum(l.value_cents) filter (where l.status = 'won' and ${range("l.closed_at")}), 0)::float8 as "wonCents"`;
    const from_ = sql`from ${leads} l cross join ${tenantSettings} s`;
    const hit = sql`where ${range("l.created_at")} or ${range("l.closed_at")}`;
    type Raw = Omit<ReportRow, "name"> & { name: string | null };
    const bySource = await tx.execute<Raw>(sql`select l.source as key, null as name, ${totals} ${from_} ${hit} group by l.source`);
    const byPerson = await tx.execute<Raw>(sql`select l.assigned_to::text as key, u.name, ${totals} ${from_} left join ${users} u on u.id = l.assigned_to ${hit} group by l.assigned_to, u.name`);
    const reasons = await tx.execute<{ key: string; n: number; cents: number }>(sql`select l.lost_reason as key, count(*)::int as n, coalesce(sum(l.value_cents), 0)::float8 as cents ${from_} where l.status = 'lost' and ${range("l.closed_at")} group by l.lost_reason order by n desc`);
    const named = (rows: Raw[], name: (r: Raw) => string): ReportRow[] => rows.map((r) => ({ ...r, name: name(r) })).sort((a, b) => b.won - a.won || b.created - a.created || a.name.localeCompare(b.name));
    const sources_ = named(bySource, (r) => labelOf(sources as Option[], r.key!));
    const sum = (k: "created" | "won" | "lost" | "wonCents") => sources_.reduce((n, r) => n + r[k], 0);
    return {
      total: { created: sum("created"), won: sum("won"), lost: sum("lost"), wonCents: sum("wonCents") },
      bySource: sources_,
      byPerson: named(byPerson, (r) => r.name ?? "Nobody assigned"),
      lostReasons: reasons.map((r) => ({ name: labelOf(lostReasons as Option[], r.key), n: r.n, cents: r.cents })),
    };
  });
export const conversion = (r: { won: number; lost: number }) => (r.won + r.lost ? Math.round((100 * r.won) / (r.won + r.lost)) : null);
