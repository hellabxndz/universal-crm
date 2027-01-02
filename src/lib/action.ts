import "server-only";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { INSUFFICIENT_PRIVILEGE, pgErrorCode } from "@/db";
import type { Match } from "./customers/duplicates";
import { UserError } from "./errors";
import { errorFields, log } from "./log";

export type ActionState = { ok?: true; message?: string; error?: string; link?: string; codes?: string[]; setup?: { secret: string; qr: string }; matches?: Match[]; conflicts?: string[] } | null;
export type Action = (prev: ActionState, fd: FormData) => Promise<ActionState>;

/** Turns expected failures into messages. Anything unexpected is logged and never shown in detail. */
export async function run(fn: () => Promise<Exclude<ActionState, null> | void>): Promise<ActionState> {
  try {
    return { ok: true, ...((await fn()) ?? {}) };
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof UserError) return { error: e.message };
    if (e instanceof z.ZodError) return { error: e.issues[0]?.message ?? "Check the form and try again." };
    log("error", "action.failed", errorFields(e));
    if (pgErrorCode(e) === INSUFFICIENT_PRIVILEGE) return { error: "You don't have permission to do that." };
    return { error: "Something went wrong and nothing was changed. Try again." };
  }
}

export const field = (fd: FormData, name: string) => {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
};
