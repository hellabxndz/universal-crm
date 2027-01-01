/**
 * How a total is reached. Used by the server when saving and by the editor while typing, so what people
 * see is what is stored. Rates and percentages are in thousandths of a percent: 8875 is 8.875%.
 */
export type Share = { kind: "percent" | "amount"; value: number } | null;
export type PricedLine = { quantity: number; unitPriceCents: number; taxable: boolean };
export const MAX_TOTAL = 100_000_000_000;

/** a × b ÷ by, rounded half up, without losing precision on large amounts. */
function scale(a: number, b: number, by: number) {
  const [n, d] = [BigInt(a) * BigInt(b), BigInt(by)];
  return Number((n * 2n + d) / (d * 2n));
}
/** Quantities have up to three decimals. */
export const lineAmount = (l: Pick<PricedLine, "quantity" | "unitPriceCents">) => scale(Math.round(l.quantity * 1000), l.unitPriceCents, 1000);
export const share = (s: Share, of: number) => (!s ? 0 : Math.min(of, s.kind === "amount" ? s.value : scale(of, s.value, 100_000)));

/** The discount comes off taxable and untaxed lines alike, in proportion, before tax. */
export function totals(lines: PricedLine[], discount: Share, taxRate: number) {
  const amounts = lines.map(lineAmount);
  const subtotalCents = amounts.reduce((n, a) => n + a, 0);
  const taxable = lines.reduce((n, l, i) => n + (l.taxable ? amounts[i]! : 0), 0);
  const discountCents = share(discount, subtotalCents);
  const taxedDiscount = subtotalCents ? scale(discountCents, taxable, subtotalCents) : 0;
  const taxCents = scale(taxable - taxedDiscount, taxRate, 100_000);
  return { amounts, subtotalCents, discountCents, taxCents, totalCents: subtotalCents - discountCents + taxCents };
}

/** Splits into equal parts; the cents that don't divide go on the first one. */
export const splitEvenly = (total: number, parts: number) => {
  const each = Math.floor(total / parts);
  return Array.from({ length: parts }, (_, i) => (i ? each : total - each * (parts - 1)));
};

export type Installment = { label: string; dueOn: string; amountCents: number };
/** What is left of each installment. Payments settle the earliest ones first. */
export function remaining<T extends Installment>(list: T[], paidCents: number) {
  let left = paidCents;
  return list.map((i) => {
    const used = Math.min(left, i.amountCents);
    left -= used;
    return { ...i, openCents: i.amountCents - used };
  });
}

/** "8.875" to 8875. Null when it isn't a percentage. */
export function parsePercent(v: string) {
  const m = /^(\d{1,3})(?:\.(\d{1,3}))?\s*%?$/.exec(v.trim());
  const n = m ? Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0")) : NaN;
  return n <= 100_000 ? n : null;
}
/** "1,250.50" to cents. Null when it isn't an amount. */
export function parseMoney(v: string) {
  const m = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(v.trim());
  const n = m ? Number(m[1]!.replaceAll(",", "")) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : NaN;
  return n <= MAX_TOTAL ? n : null;
}
export const percentText = (rate: number) => `${rate / 1000}%`;
