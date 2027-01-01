import "server-only";
import { asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@/db";
import { UserError } from "@/lib/errors";
import { amount, optionalText, text } from "@/lib/input";
import { inModule } from "@/lib/modules/config";
import { writeAudit, type Actor } from "@/lib/workspace/audit";

const { catalogItems } = schema;
export type CatalogItem = typeof catalogItems.$inferSelect;

export const CatalogInput = z.object({
  kind: z.enum(["service", "product"], "Choose service or product."),
  name: text("a name", 160),
  description: optionalText("the description", 2000),
  unit: optionalText("the unit", 20),
  price: amount("a price").refine((c) => c <= 1_000_000_000, "That price is too high."),
  taxable: z.boolean(),
});

export const listCatalog = (actor: Actor, archived = false) =>
  inModule(actor, "estimates.view", (tx) =>
    tx.select().from(catalogItems).where(archived ? isNotNull(catalogItems.archivedAt) : isNull(catalogItems.archivedAt)).orderBy(sql`lower(${catalogItems.name})`, asc(catalogItems.id)).limit(1000));

/** Prices on estimates and invoices that already exist don't change. */
export async function saveCatalogItem(actor: Actor, raw: z.input<typeof CatalogInput>, id?: string) {
  const { price, ...input } = CatalogInput.parse(raw);
  return inModule(actor, "catalog.manage", async (tx) => {
    const values = { ...input, priceCents: price };
    const [row] = id
      ? await tx.update(catalogItems).set({ ...values, updatedAt: new Date() }).where(eq(catalogItems.id, id)).returning({ id: catalogItems.id })
      : await tx.insert(catalogItems).values({ tenantId: actor.tenantId, ...values }).returning({ id: catalogItems.id });
    if (!row) throw new UserError("That service was removed.");
    await writeAudit(tx, actor, id ? "catalog.updated" : "catalog.added", { entityType: "catalog", entityId: row.id, details: { name: input.name, price } });
    return row.id;
  });
}

export const setCatalogArchived = (actor: Actor, id: string, archived: boolean) =>
  inModule(actor, "catalog.manage", async (tx) => {
    const [row] = await tx.update(catalogItems).set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() }).where(eq(catalogItems.id, id)).returning({ name: catalogItems.name });
    if (!row) throw new UserError("That service was removed.");
    await writeAudit(tx, actor, archived ? "catalog.archived" : "catalog.restored", { entityType: "catalog", entityId: id, details: { name: row.name } });
  });
