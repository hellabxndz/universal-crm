import { z } from "zod";

/** Form fields shared by every record. A blank field is stored as null, never as an empty string. */
export const blankToNull = (v: unknown) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v);

export const text = (what: string, max: number) => z.string().trim().min(1, `Enter ${what}.`).max(max, `That's too long. Use up to ${max} characters for ${what}.`);
export const optionalText = (what: string, max: number) => z.preprocess(blankToNull, text(what, max).nullable());
export const optionalEmail = z.preprocess((v) => blankToNull(typeof v === "string" ? v.trim().toLowerCase() : v), z.email("Enter a valid email.").max(254).nullable());
export const optionalPhone = z.preprocess(
  blankToNull,
  z.string().trim().max(40, "That phone number is too long.").refine((p) => p.replace(/\D/g, "").length >= 7, "Enter a full phone number.").nullable(),
);
export const optionalId = z.preprocess(blankToNull, z.uuid("Choose from the list.").nullable());
export const dateOnly = z.iso.date("Choose a date.");

/** "1,250.50" or "$1250.5" to cents. */
export const optionalMoney = z.preprocess(
  blankToNull,
  z.string().trim().transform((v, ctx) => {
    const m = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(v);
    const cents = m ? Number(m[1]!.replaceAll(",", "")) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : NaN;
    if (!Number.isSafeInteger(cents) || cents > 100_000_000_000) {
      ctx.addIssue({ code: "custom", message: "Enter an amount like 1250 or 1,250.50." });
      return z.NEVER;
    }
    return cents;
  }).nullable(),
);

/** Escapes what LIKE treats as wildcards, so searching for "50%" means just that. */
export const likeTerm = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;
export const isId = (v: string) => z.uuid().safeParse(v).success;
