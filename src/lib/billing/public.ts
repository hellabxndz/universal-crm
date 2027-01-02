import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { unscopedAppDb } from "@/db";
import { UserError } from "@/lib/errors";
import { optionalText, signature, text } from "@/lib/input";
import { enforceLimits } from "@/lib/rate-limit";
import { remaining } from "./math";

// The customer isn't signed in. These calls go through database functions that accept only the key in
// their link, and return only what their page shows.

const keyShape = /^[A-Za-z0-9_-]{43}$/;
type Line = { name: string; description: string | null; quantity: number; unit: string | null; price: number; amount: number };
type Common = {
  tenantId: string; number: number; title: string; to: string; notes: string | null; terms: string | null; currency: string; lines: Line[];
  subtotal: number; discount: number; tax: number; taxName: string | null; taxRate: number; total: number; letterhead: string | null; email: string | null; phone: string | null;
};
export type PublicEstimate = Common & {
  status: "sent" | "approved" | "declined"; revision: number; validUntil: string; expired: boolean; sentOn: string | null; deposit: number; decidedOn: string | null; signer: string | null; signature: string | null;
};
export type PublicInvoice = Common & {
  id: string; status: "issued" | "void"; issuedOn: string; paid: number; today: string; howToPay: string | null; account: string | null;
  installments: { label: string; dueOn: string; amount: number; open: number }[]; payments: { on: string; method: string; amount: number; refunded: number }[];
};

export async function publicEstimate(key: string) {
  if (!keyShape.test(key)) return null;
  const [r] = await unscopedAppDb().execute<{ d: PublicEstimate | null }>(sql`select app.public_estimate(${key}) as d`);
  return r?.d ?? null;
}

export async function publicInvoice(key: string): Promise<PublicInvoice | null> {
  if (!keyShape.test(key)) return null;
  const [r] = await unscopedAppDb().execute<{ d: PublicInvoice | null }>(sql`select app.public_invoice(${key}) as d`);
  if (!r?.d) return null;
  const open = remaining(r.d.installments.map((i) => ({ label: i.label, dueOn: i.dueOn, amountCents: i.amount })), r.d.paid);
  return { ...r.d, installments: open.map((i) => ({ label: i.label, dueOn: i.dueOn, amount: i.amountCents, open: i.openCents })) };
}

const Answer = z.object({ revision: z.number().int(), name: text("your full name", 160), signature, reason: optionalText("the reason", 1000) });
const WHY = {
  missing: "This estimate isn't available any more. Contact us and we'll help.",
  changed: "This estimate was updated while you had it open. The page now shows the new version. Read it again, then decide.",
  closed: "This estimate was already answered. Reload the page to see it.",
  expired: "This estimate has expired. Contact us for a new one.",
};

/** Approval holds the name, time, address and browser it came from, and the estimate can't change after it. */
export async function answerEstimate(key: string, approve: boolean, raw: z.input<typeof Answer>, client: { ip: string | null; userAgent: string | null }) {
  const a = Answer.parse(raw);
  if (!keyShape.test(key)) throw new UserError(WHY.missing);
  await enforceLimits([`estimate:${key}`, 20, 3600]);
  const [r] = await unscopedAppDb().execute<{ r: "ok" | keyof typeof WHY }>(sql`select app.answer_estimate(${key}, ${a.revision}, ${approve}, ${a.name}, ${a.signature}, ${a.reason}, ${client.ip}, ${client.userAgent}) as r`);
  if (r?.r !== "ok") throw new UserError(WHY[r?.r ?? "missing"]);
}
