import { z } from "zod";
import { parseMoney } from "./billing/math";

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
  z.string().transform((v, ctx) => {
    const cents = parseMoney(v);
    if (cents === null) ctx.addIssue({ code: "custom", message: "Enter an amount like 1250 or 1,250.50." });
    return cents ?? z.NEVER;
  }).nullable(),
);
export const amount = (what: string) => optionalMoney.refine((v) => v !== null, `Enter ${what}.`).transform((v) => v!);

/** A finger-drawn signature as a path of whole-number points. Nothing else can be stored in it. */
export const signature = z.preprocess(blankToNull, z.string().max(20_000, "That signature is too detailed. Clear it and sign again.").regex(/^[ML0-9 ]+$/, "Clear the signature and sign again.").nullable());

/** Escapes what LIKE treats as wildcards, so searching for "50%" means just that. */
export const likeTerm = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;
export const isId = (v: string) => z.uuid().safeParse(v).success;
