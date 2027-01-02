import "server-only";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { schema, type Tx } from "@/db";
import { ForbiddenError, UserError } from "@/lib/errors";
import { inModule } from "@/lib/modules/config";
import { writeAudit, type Actor } from "@/lib/workspace/audit";

const { customers, customerContacts, customerAddresses, duplicateDismissals, files, leads, timelineEntries, followUps, jobs, appointments, estimates, invoices, portalAccounts, serviceRequests, portalMessages, agreements } = schema;

export type Match = { id: string; name: string; email: string | null; phone: string | null; why: string };

/** Live customers sharing an email, phone number or name with these details, strongest reason first. */
export async function findMatches(tx: Tx, who: { name: string; email: string | null; phone: string | null }, except?: string): Promise<Match[]> {
  const rows = await tx.execute<Match & { rank: number }>(sql`
    with who as (select app.name_key(${who.name}) as name_key, ${who.email}::text as email, app.phone_key(${who.phone}) as phone_key)
    select * from (
      select distinct on (c.id) c.id, c.name, c.email, c.phone, m.why, m.rank
      from who cross join lateral (
        select id, 'same email' as why, 1 as rank from ${customers} where email = who.email
        union all select customer_id, 'same email as a contact', 2 from ${customerContacts} where email = who.email
        union all select id, 'same phone number', 3 from ${customers} where phone_key = who.phone_key and length(who.phone_key) >= 7
        union all select customer_id, 'same phone number as a contact', 4 from ${customerContacts} where phone_key = who.phone_key and length(who.phone_key) >= 7
        union all select id, 'same name', 5 from ${customers} where name_key = who.name_key
      ) m join ${customers} c on c.id = m.id
      where c.archived_at is null ${except ? sql`and c.id <> ${except}::uuid` : sql``}
      order by c.id, m.rank
    ) best order by rank, lower(name) limit 10`);
  return rows.map(({ id, name, email, phone, why }) => ({ id, name, email, phone, why }));
}

export type Pair = { a: Match; b: Match; why: string };

/** Pairs of live customers that look like the same one, leaving out pairs someone has ruled out. */
export const listDuplicates = (actor: Actor) =>
  inModule(actor, "customers.merge", async (tx): Promise<Pair[]> => {
    const rows = await tx.execute<{ a: Match; b: Match; why: string }>(sql`
      with live as (select id, name, email, phone, name_key, phone_key from ${customers} where archived_at is null),
      pairs as (
        select a.id as a, b.id as b, 'same email' as why, 1 as rank from live a join live b on a.email = b.email and a.id < b.id
        union all select a.id, b.id, 'same phone number', 2 from live a join live b on a.phone_key = b.phone_key and a.id < b.id and length(a.phone_key) >= 7
        union all select a.id, b.id, 'same name', 3 from live a join live b on a.name_key = b.name_key and a.id < b.id
      ),
      best as (select distinct on (a, b) a, b, why, rank from pairs p
        where not exists (select 1 from ${duplicateDismissals} d where d.customer_a = p.a and d.customer_b = p.b)
        order by a, b, rank)
      select to_jsonb(x) as a, to_jsonb(y) as b, why from best join live x on x.id = best.a join live y on y.id = best.b
      order by rank, lower(x.name) limit 100`);
    return rows.map(({ a, b, why }) => ({ a, b, why }));
  });

export const dismissDuplicate = (actor: Actor, one: string, two: string) =>
  inModule(actor, "customers.merge", async (tx) => {
    const both = await tx.select({ id: customers.id, name: customers.name }).from(customers).where(inArray(customers.id, [one, two])).orderBy(customers.id);
    if (both.length !== 2) throw new UserError("One of those customers doesn't exist any more.");
    await tx.insert(duplicateDismissals).values({ tenantId: actor.tenantId, customerA: both[0]!.id, customerB: both[1]!.id, createdBy: actor.userId }).onConflictDoNothing();
    await writeAudit(tx, actor, "customer.not_duplicate", { entityType: "customer", entityId: one, details: { name: both[0]!.name, other: both[1]!.name } });
  });

/**
 * Every column that points at a customer and has to follow a merge. tests/customers.test.ts compares
 * this with the database's foreign keys, so a table added later can't be forgotten.
 */
export const FOLLOWS_MERGE = [
  [customerContacts, "customerId"], [customerAddresses, "customerId"], [files, "customerId"], [timelineEntries, "customerId"],
  [followUps, "customerId"], [leads, "customerId"], [leads, "referredById"], [customers, "mergedIntoId"],
  [jobs, "customerId"], [appointments, "customerId"], [estimates, "customerId"], [invoices, "customerId"],
  [portalAccounts, "customerId"], [serviceRequests, "customerId"], [portalMessages, "customerId"], [agreements, "customerId"],
] as const;

/** Moves everything from one customer to another and archives the empty record. Nothing is thrown away. */
export const mergeCustomers = (actor: Actor, keepId: string, otherId: string) =>
  inModule(actor, "customers.merge", async (tx) => {
    if (keepId === otherId) throw new UserError("Choose two different customers.");
    // Locked in id order, so two people merging the same pair in opposite directions can't both succeed.
    const rows = await tx.select().from(customers).where(inArray(customers.id, [keepId, otherId])).orderBy(customers.id).for("update");
    const keep = rows.find((r) => r.id === keepId), other = rows.find((r) => r.id === otherId);
    if (!keep || !other || keep.mergedIntoId || other.mergedIntoId) throw new UserError("One of those customers was already merged or deleted. Reload the page.");

    for (const [table, column] of FOLLOWS_MERGE) {
      const t = table as typeof leads;
      const c = column as "customerId";
      await tx.update(t).set({ [c]: keepId }).where(eq(t[c], otherId));
    }
    // A different email or phone on the old record is kept as a contact instead of being dropped.
    const lostEmail = other.email && keep.email && other.email !== keep.email ? other.email : null;
    const lostPhone = other.phone && keep.phone && other.phoneKey !== keep.phoneKey ? other.phone : null;
    if (lostEmail || lostPhone) await tx.insert(customerContacts).values({ tenantId: actor.tenantId, customerId: keepId, name: other.name, title: "From a merged record", email: lostEmail, phone: lostPhone });
    const tags = [...new Map([...other.tags, ...keep.tags].map((t) => [t.toLowerCase(), t])).values()].slice(0, 20);
    await tx.update(customers).set({ email: keep.email ?? other.email, phone: keep.phone ?? other.phone, tags, updatedAt: new Date() }).where(eq(customers.id, keepId));
    const done = await tx.update(customers).set({ mergedIntoId: keepId, archivedAt: new Date(), updatedAt: new Date() }).where(and(eq(customers.id, otherId), ne(customers.id, keepId))).returning({ id: customers.id });
    if (!done.length) throw new ForbiddenError();
    await tx.delete(duplicateDismissals).where(or(eq(duplicateDismissals.customerA, otherId), eq(duplicateDismissals.customerB, otherId)));
    await writeAudit(tx, actor, "customer.merged", { entityType: "customer", entityId: keepId, details: { name: keep.name, other: other.name, other_id: otherId } });
  });

/** Existing customers a lead might already be. */
export const matchesFor = (actor: Actor, who: { name: string; email: string | null; phone: string | null }) => inModule(actor, "customers.view", (tx) => findMatches(tx, who));
