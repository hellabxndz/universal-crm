import "server-only";
import type { Member } from "@/lib/auth/context";
import { readerOf } from "@/lib/auth/context";
import type { EditorValues, Tax } from "@/components/billing-client";
import { moneyInput } from "@/lib/format";
import { listCatalog } from "./catalog";

type Stored = { title: string; notes: string | null; terms: string | null; discountKind: "percent" | "amount" | null; discountValue: number | null; taxName: string | null; taxRate: number };
type Line = { catalogItemId: string | null; name: string; description: string | null; unit: string | null; quantity: number; unitPriceCents: number; taxable: boolean };

/** A stored discount or deposit, the way it was typed. */
export const shareValues = (kind: "percent" | "amount" | null, value: number | null) => ({ kind: kind ?? ("none" as const), value: value === null ? "" : kind === "percent" ? String(value / 1000) : moneyInput(value) });

/** What the editor needs besides the document: the price list, the taxes and the one already used. */
export async function editorSetup(m: Member, doc?: Stored) {
  const { taxRates, defaultTax } = m.config.modules.billing.settings;
  const current = doc?.taxName ? taxRates.find((t) => t.name === doc.taxName && t.rate === doc.taxRate) : undefined;
  // A tax since renamed or removed stays on the document until someone picks another.
  const taxes: Tax[] = doc?.taxName && !current ? [{ key: "keep", name: doc.taxName, rate: doc.taxRate }, ...taxRates] : taxRates;
  const catalog = (await listCatalog(readerOf(m))).map(({ id, name, description, unit, priceCents, taxable }) => ({ id, name, description, unit, priceCents, taxable }));
  return { taxes, catalog, tax: doc ? (doc.taxName ? (current?.key ?? "keep") : "") : (defaultTax ?? "") };
}

export const editorValues = (doc: Stored, recipient: string, lines: Line[], tax: string): EditorValues => ({
  title: doc.title, recipient, notes: doc.notes ?? "", terms: doc.terms ?? "", tax, discount: shareValues(doc.discountKind, doc.discountValue),
  lines: lines.map((l) => ({ catalogItemId: l.catalogItemId, name: l.name, description: l.description, unit: l.unit, quantity: String(l.quantity), price: moneyInput(l.unitPriceCents), taxable: l.taxable })),
});
