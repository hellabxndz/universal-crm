import "server-only";
import { and, asc, desc, eq, ilike, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { schema, type Tx } from "@/db";
import { UserError } from "@/lib/errors";
import { likeTerm, optionalEmail, optionalPhone, optionalText, text } from "@/lib/input";
import { inModule } from "@/lib/modules/config";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { findMatches, type Match } from "./duplicates";
import { deleteObjects } from "./files";

const { customers, customerContacts, customerAddresses, leads, files, invoices } = schema;
export const CUSTOMER_PAGE = 50;

const tagList = z
  .string()
  .transform((s) => [...new Map(s.split(",").map((t) => t.trim().replace(/\s+/g, " ")).filter(Boolean).map((t) => [t.toLowerCase(), t])).values()])
  .pipe(z.array(z.string().max(40, "Use shorter tags, up to 40 characters.")).max(20, "Use at most 20 tags."));

export const CustomerInput = z.object({
  kind: z.enum(["person", "business"], "Choose person or business."),
  name: text("a name", 160),
  email: optionalEmail,
  phone: optionalPhone,
  tags: tagList,
});
export const AddressInput = z.object({
  label: optionalText("the label", 60),
  line1: text("a street address", 200),
  line2: optionalText("the second line", 200),
  city: optionalText("the city", 120),
  region: optionalText("the state", 120),
  postalCode: optionalText("the ZIP code", 20),
  accessNotes: optionalText("the access notes", 1000),
});
export const ContactInput = z.object({ name: text("a name", 160), title: optionalText("the role", 120), email: optionalEmail, phone: optionalPhone });

export type CustomerFilter = { q?: string; tag?: string; archived?: boolean; sort?: "name" | "newest"; page?: number };

/** Matches a name, email or phone on the customer or any of their contacts, or a street address. */
function matching(q: string): SQL | undefined {
  const term = likeTerm(q);
  const digits = q.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  const phone = digits.length >= 3 && !/[a-z@]/i.test(q) ? likeTerm(digits) : null;
  return or(
    ilike(customers.name, term),
    ilike(customers.email, term),
    phone ? ilike(customers.phoneKey, phone) : undefined,
    sql`exists (select 1 from ${customerContacts} k where k.customer_id = ${customers.id} and (k.name ilike ${term} or k.email ilike ${term}${phone ? sql` or k.phone_key ilike ${phone}` : sql``}))`,
    sql`exists (select 1 from ${customerAddresses} a where a.customer_id = ${customers.id} and concat_ws(' ', a.line1, a.line2, a.city, a.region, a.postal_code) ilike ${term})`,
  );
}

export const listCustomers = (actor: Actor, f: CustomerFilter = {}) =>
  inModule(actor, "customers.view", async (tx) => {
    const where = and(
      f.archived ? and(isNotNull(customers.archivedAt), isNull(customers.mergedIntoId)) : isNull(customers.archivedAt),
      f.q?.trim() ? matching(f.q.trim()) : undefined,
      f.tag ? sql`${f.tag} = any(${customers.tags})` : undefined,
    );
    const rows = await tx
      .select({ id: customers.id, kind: customers.kind, name: customers.name, email: customers.email, phone: customers.phone, tags: customers.tags, createdAt: customers.createdAt, total: sql<number>`count(*) over ()::int` })
      .from(customers).where(where)
      .orderBy(...(f.sort === "newest" ? [desc(customers.createdAt)] : [sql`lower(${customers.name})`]), asc(customers.id))
      .limit(CUSTOMER_PAGE).offset(((f.page ?? 1) - 1) * CUSTOMER_PAGE);
    return { rows, total: rows[0]?.total ?? 0 };
  });

export const listTags = (actor: Actor) =>
  inModule(actor, "customers.view", async (tx) =>
    (await tx.execute<{ tag: string }>(sql`select t.tag from ${customers} c, unnest(c.tags) t(tag) where c.archived_at is null group by t.tag order by lower(t.tag)`)).map((r) => r.tag));

/** For choosing a customer in a form: who referred a lead, or which record it belongs to. */
export const pickCustomers = (actor: Actor, q: string) =>
  inModule(actor, "customers.view", (tx) =>
    tx.select({ id: customers.id, name: customers.name, email: customers.email, phone: customers.phone }).from(customers)
      .where(and(isNull(customers.archivedAt), q.trim() ? matching(q.trim()) : undefined)).orderBy(sql`lower(${customers.name})`).limit(8));

export const getCustomer = (actor: Actor, id: string) =>
  inModule(actor, "customers.view", async (tx) => {
    const [customer] = await tx.select().from(customers).where(eq(customers.id, id));
    if (!customer) return null;
    const [contacts, addresses] = [
      await tx.select().from(customerContacts).where(eq(customerContacts.customerId, id)).orderBy(customerContacts.createdAt),
      await tx.select().from(customerAddresses).where(eq(customerAddresses.customerId, id)).orderBy(customerAddresses.createdAt),
    ];
    return { customer, contacts, addresses };
  });

/** Throws unless the customer is in this workspace and can take changes. */
export async function editableCustomer(tx: Tx, id: string) {
  const [c] = await tx.select({ id: customers.id, name: customers.name, mergedIntoId: customers.mergedIntoId }).from(customers).where(eq(customers.id, id));
  if (!c) throw new UserError("That customer doesn't exist any more.");
  if (c.mergedIntoId) throw new UserError("That customer was merged into another record. Open that one instead.");
  return c;
}

const fields = (v: z.output<typeof CustomerInput>) => ({ kind: v.kind, name: v.name, email: v.email, phone: v.phone, tags: v.tags });

/** Saves nothing when the person looks like an existing customer, unless told that they aren't. */
export async function createCustomer(actor: Actor, raw: z.input<typeof CustomerInput>, notADuplicate = false): Promise<{ id: string } | { matches: Match[] }> {
  const input = CustomerInput.parse(raw);
  return inModule(actor, "customers.edit", async (tx) => {
    if (!notADuplicate) {
      const matches = await findMatches(tx, input);
      if (matches.length) return { matches };
    }
    return { id: await insertCustomer(tx, actor, input) };
  });
}

export async function insertCustomer(tx: Tx, actor: Actor, input: z.output<typeof CustomerInput>) {
  const [row] = await tx.insert(customers).values({ tenantId: actor.tenantId, createdBy: actor.userId, ...fields(input) }).returning({ id: customers.id });
  await writeAudit(tx, actor, "customer.created", { entityType: "customer", entityId: row!.id, details: { name: input.name } });
  return row!.id;
}

export async function updateCustomer(actor: Actor, id: string, raw: z.input<typeof CustomerInput>) {
  const input = CustomerInput.parse(raw);
  await inModule(actor, "customers.edit", async (tx) => {
    await editableCustomer(tx, id);
    await tx.update(customers).set({ ...fields(input), updatedAt: new Date() }).where(eq(customers.id, id));
    await writeAudit(tx, actor, "customer.updated", { entityType: "customer", entityId: id, details: { name: input.name } });
  });
}

export const setArchived = (actor: Actor, id: string, archived: boolean) =>
  inModule(actor, "customers.edit", async (tx) => {
    const c = await editableCustomer(tx, id);
    await tx.update(customers).set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() }).where(eq(customers.id, id));
    await writeAudit(tx, actor, archived ? "customer.archived" : "customer.restored", { entityType: "customer", entityId: id, details: { name: c.name } });
  });

/** Erases the customer with everything attached. Refused once they have been billed: those are the business's books. */
export async function deleteCustomer(actor: Actor, id: string) {
  const keys = await inModule(actor, "customers.delete", async (tx) => {
    const c = await editableCustomer(tx, id);
    const theirs = sql`${invoices.customerId} in (select x.id from ${customers} x where x.id = ${id} or x.merged_into_id = ${id})`;
    const [billed] = await tx.select({ n: sql<number>`count(*)::int` }).from(invoices).where(and(theirs, ne(invoices.status, "draft")));
    if (billed!.n) throw new UserError("This customer has invoices, which your financial records need. Archive them instead.");
    await tx.delete(invoices).where(theirs);
    const stored = await tx.select({ id: files.id }).from(files).innerJoin(customers, eq(customers.id, files.customerId)).where(or(eq(customers.id, id), eq(customers.mergedIntoId, id)));
    const [n] = await tx.select({ leads: sql<number>`count(*)::int` }).from(leads).where(eq(leads.customerId, id));
    const gone = await tx.delete(customers).where(eq(customers.id, id)).returning({ id: customers.id });
    if (!gone.length) throw new UserError("That customer doesn't exist any more.");
    await writeAudit(tx, actor, "customer.deleted", { entityType: "customer", entityId: id, details: { name: c.name, leads: n!.leads, files: stored.length } });
    return stored.map((f) => f.id);
  });
  await deleteObjects(actor.tenantId, keys);
}

// Both tables have id, tenant_id and customer_id, which is all the shared queries below rely on.
const PARTS = { contact: customerContacts, address: customerAddresses as unknown as typeof customerContacts };
export type Part = keyof typeof PARTS;

/** Adds a contact or address, or replaces one when `partId` is given. */
export async function savePart(actor: Actor, customerId: string, part: Part, raw: unknown, partId?: string) {
  const values = part === "contact" ? ContactInput.parse(raw) : AddressInput.parse(raw);
  await inModule(actor, "customers.edit", async (tx) => {
    const c = await editableCustomer(tx, customerId);
    const t = PARTS[part];
    if (partId) {
      const rows = await tx.update(t).set(values as Partial<typeof customerContacts.$inferInsert>).where(and(eq(t.id, partId), eq(t.customerId, customerId))).returning({ id: t.id });
      if (!rows.length) throw new UserError("That was removed by someone else. Reload the page.");
    } else {
      await tx.insert(t).values({ tenantId: actor.tenantId, customerId, ...values } as typeof customerContacts.$inferInsert);
    }
    await writeAudit(tx, actor, `customer.${part}_saved`, { entityType: "customer", entityId: customerId, details: { name: c.name } });
  });
}

export const removePart = (actor: Actor, customerId: string, part: Part, partId: string) =>
  inModule(actor, "customers.edit", async (tx) => {
    const c = await editableCustomer(tx, customerId);
    const t = PARTS[part];
    const rows = await tx.delete(t).where(and(eq(t.id, partId), eq(t.customerId, customerId))).returning({ id: t.id });
    if (rows.length) await writeAudit(tx, actor, `customer.${part}_removed`, { entityType: "customer", entityId: customerId, details: { name: c.name } });
  });
