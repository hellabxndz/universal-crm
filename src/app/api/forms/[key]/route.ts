import { z } from "zod";
import { getClient } from "@/lib/auth/context";
import { UserError } from "@/lib/errors";
import { errorFields, log } from "@/lib/log";
import { submitForm, TooManyError } from "@/lib/sales/forms";

// Any website may post here: the key only lets it add a lead, and no cookie or session is read.
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
const MAX_BYTES = 32_000;
const str = (v: unknown) => (typeof v === "string" ? v : "");

export const OPTIONS = () => new Response(null, { status: 204, headers: cors });

async function readBody(request: Request) {
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  for (let size = 0; reader; ) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > MAX_BYTES) throw new UserError("That request is too large.");
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** A lead from a customer's own website form or another system. Plain HTML forms land on a thank-you page. */
export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const json = !!request.headers.get("content-type")?.includes("application/json");
  const answer = (status: number, body: object) => Response.json(body, { status, headers: cors });
  try {
    const body = await readBody(request);
    let data: Record<string, unknown>;
    try {
      data = json ? z.record(z.string(), z.unknown()).parse(JSON.parse(body)) : Object.fromEntries(new URLSearchParams(body));
    } catch {
      return answer(400, { error: "Send a JSON object or form fields." });
    }
    await submitForm(key, { name: str(data.name), email: str(data.email), phone: str(data.phone), address: str(data.address), details: str(data.details) }, (await getClient()).ip);
  } catch (e) {
    if (e instanceof TooManyError) return answer(429, { error: e.message });
    if (e instanceof z.ZodError) return answer(400, { error: e.issues[0]?.message });
    if (e instanceof UserError) return answer(400, { error: e.message });
    log("error", "form.failed", errorFields(e));
    return answer(500, { error: "Something went wrong. Try again." });
  }
  if (!json && request.headers.get("accept")?.includes("text/html")) return new Response(null, { status: 303, headers: { Location: `/f/${key}?sent=1` } });
  return answer(200, { ok: true });
}
