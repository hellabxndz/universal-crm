export const money = (cents: number, currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
/** Always with cents, so columns line up on estimates and invoices. */
export const exact = (cents: number, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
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

/** Minutes as people say them: "45 min", "2 h", "2 h 30 min". */
export const duration = (minutes: number) => [Math.floor(minutes / 60) && `${Math.floor(minutes / 60)} h`, (minutes % 60 || minutes < 60) && `${Math.round(minutes % 60)} min`].filter(Boolean).join(" ");
/** The clock time where the business is, as HH:MM, for a time field. */
export const timeIn = (timeZone: string, at: Date) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(at);
export const clock = (at: Date, timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(at);
type Address = { line1: string; line2?: string | null; city?: string | null; region?: string | null; postalCode?: string | null };
export const addressLines = (a: Address) => [[a.line1, a.line2].filter(Boolean).join(", "), [a.city, [a.region, a.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean);
export const mapHref = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
/** A time of day as stored, "13:30" or "13:30:00", the way people read it. */
export const wallClock = (t: string) => clock(new Date(`1970-01-01T${t.slice(0, 5)}:00Z`), "UTC");
