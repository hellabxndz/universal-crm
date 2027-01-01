import "server-only";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, type Tx } from "@/db";
import { sendEmail } from "@/lib/email";
import { UserError } from "@/lib/errors";
import { addressLines } from "@/lib/format";
import { amount, optionalEmail, optionalId, optionalText, text } from "@/lib/input";
import type { BillingSettings } from "@/lib/modules/registry";
import { enforceLimits } from "@/lib/rate-limit";
import { tenantUrl } from "@/lib/auth/service";
import type { Actor } from "@/lib/workspace/audit";
import { MAX_TOTAL, parseMoney, parsePercent, totals, type Share } from "./math";

/** What estimates and invoices have in common: priced lines, a discount and a tax. */
const quantity = z.string().trim().regex(/^\d{1,7}(\.\d{1,3})?$/, "Enter a quantity like 1 or 2.5.").transform(Number).refine((q) => q > 0 && q <= 1_000_000, "Enter a quantity above zero.");
const Line = z.object({
  catalogItemId: optionalId,
  name: text("a name for every line", 160),
  description: optionalText("the line's description", 2000),
  unit: optionalText("the unit", 20),
  quantity,
  price: amount("a price on every line").refine((c) => c <= 1_000_000_000, "That price is too high."),
  taxable: z.boolean(),
});
export const ShareInput = z.object({ kind: z.enum(["none", "percent", "amount"]), value: z.string() }).transform(({ kind, value }, ctx): Share => {
  if (kind === "none" || !value.trim()) return null;
  const v = kind === "percent" ? parsePercent(value) : parseMoney(value);
  if (v === null) ctx.addIssue({ code: "custom", message: kind === "percent" ? "Enter a percentage between 0 and 100." : "Enter an amount like 50 or 1,250.50." });
  return v ? { kind, value: v } : null;
});
export const DocumentInput = z.object({
  title: text("a title", 160),
  recipient: text("who it is for", 600),
  notes: optionalText("the message", 5000),
  terms: optionalText("the terms", 10_000),
  lines: z.array(Line).min(1, "Add at least one line.").max(200, "Use at most 200 lines."),
  discount: ShareInput,
  /** A key from the settings, "" for none, or "keep" for the tax already on the document. */
  tax: z.string().max(80),
});
export type Priced = { discountKind: "percent" | "amount" | null; discountValue: number | null; taxName: string | null; taxRate: number };

export function price(input: z.output<typeof DocumentInput>, settings: BillingSettings, before?: Priced) {
  const rate = input.tax === "keep" && before ? { name: before.taxName, rate: before.taxRate } : input.tax ? settings.taxRates.find((t) => t.key === input.tax) : { name: null, rate: 0 };
  if (!rate) throw new UserError("That tax was removed from your settings. Choose another.");
  const lines = input.lines.map(({ price: unitPriceCents, ...l }, position) => ({ ...l, unitPriceCents, position }));
  const { amounts, ...sums } = totals(lines, input.discount, rate.rate);
  if (sums.subtotalCents > MAX_TOTAL) throw new UserError("That total is too large.");
  return {
    values: { ...sums, discountKind: input.discount?.kind ?? null, discountValue: input.discount?.value ?? null, taxName: rate.name, taxRate: rate.rate },
    lines: lines.map((l, i) => ({ ...l, amountCents: amounts[i]! })),
  };
}

/** A line can only point at one of this workspace's own services. */
export async function checkCatalog(tx: Tx, lines: { catalogItemId: string | null }[]) {
  const ids = [...new Set(lines.flatMap((l) => l.catalogItemId ?? []))];
  if (!ids.length) return;
  const found = await tx.select({ id: schema.catalogItems.id }).from(schema.catalogItems).where(inArray(schema.catalogItems.id, ids));
  if (found.length !== ids.length) throw new UserError("One of those services was removed. Reload the page.");
}

/** Name and first address, the way they go at the top of a letter. */
export async function recipientOf(tx: Tx, who: { customerId?: string | null; leadId?: string | null }) {
  const { customers, customerAddresses, leads } = schema;
  if (who.customerId) {
    const [c] = await tx.select({ name: customers.name, email: customers.email }).from(customers).where(eq(customers.id, who.customerId));
    if (!c) return null;
    const [a] = await tx.select().from(customerAddresses).where(eq(customerAddresses.customerId, who.customerId)).orderBy(customerAddresses.createdAt).limit(1);
    return { name: c.name, email: c.email, text: [c.name, ...(a ? addressLines(a) : [])].join("\n") };
  }
  const [l] = who.leadId ? await tx.select({ name: leads.name, email: leads.email, address: leads.address }).from(leads).where(eq(leads.id, who.leadId)) : [];
  return l ? { name: l.name, email: l.email, text: [l.name, l.address].filter(Boolean).join("\n") } : null;
}

export const publicUrl = async (tenantId: string, kind: "e" | "i", key: string) => `${await tenantUrl(tenantId)}/${kind}/${key}`;

export const DeliveryInput = z.object({ email: optionalEmail, message: optionalText("the message", 2000) });
export type Delivery = { url: string; emailed: boolean; problem?: string };

/** Emails the link when asked to and when email is connected. Either way the link comes back, to send by hand. */
export async function deliver(actor: Actor, mail: { to: string | null; message: string | null; url: string; subject: string; from: string; replyTo: string | null; intro: string; id: string }): Promise<Delivery> {
  if (!mail.to) return { url: mail.url, emailed: false };
  const sent = await sendEmail(
    { to: mail.to, fromName: mail.from, replyTo: mail.replyTo, subject: mail.subject, text: [mail.message, mail.intro, mail.url, mail.from].filter(Boolean).join("\n\n") },
    `${mail.id}-${Math.floor(Date.now() / 60_000)}`, // a double click within the minute is one email
  );
  return sent.sent ? { url: mail.url, emailed: true } : { url: mail.url, emailed: false, problem: sent.reason };
}
/** Taken before anything is saved, so nobody can use a workspace to send mail in bulk. */
export const limitMail = (actor: Actor, to: string | null) => (to ? enforceLimits([`mail:${actor.tenantId}`, 200, 3600], [`mail:${actor.tenantId}:${to}`, 10, 3600]) : undefined);
