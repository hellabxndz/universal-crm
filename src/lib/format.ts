export const money = (cents: number, currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
/** For an amount field: no symbol, so it can be edited and sent back. */
export const moneyInput = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(cents % 100 ? 2 : 0));

/** US numbers the way people write them; anything else exactly as it was typed. */
export function phoneText(phone: string) {
  const m = /^(?:\+?1[\s.-]?)?\(?(\d{3})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})$/.exec(phone.trim());
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : phone;
}
export const telHref = (phone: string) => `tel:${phone.replace(/(x|ext|#).*$/i, "").replace(/[^\d+]/g, "")}`;

/** Today's date where the business is, as YYYY-MM-DD. */
export const todayIn = (timeZone: string, now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
export const plusDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export const fileSize = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);
