import "server-only";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, unscopedAppDb } from "@/db";
import { newToken } from "@/lib/crypto";
import { ForbiddenError, UserError } from "@/lib/errors";
import { optionalEmail, optionalId, optionalPhone, optionalText, text } from "@/lib/input";
import { ensureVersion, inModule } from "@/lib/modules/config";
import { offered } from "@/lib/modules/registry";
import { can } from "@/lib/permissions";
import { underLimit } from "@/lib/rate-limit";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { assignee } from "@/lib/workspace/people";

const { leadForms, users } = schema;

export const FormInput = z.object({ name: text("a name for the form", 80), heading: text("a heading", 120), source: z.string(), assignedTo: optionalId });

export const listForms = (actor: Actor) =>
  inModule(actor, "leads.view", (tx) =>
    tx.select({ id: leadForms.id, key: leadForms.key, name: leadForms.name, heading: leadForms.heading, source: leadForms.source, enabled: leadForms.enabled, assignedTo: leadForms.assignedTo, assignee: users.name, leads: sql<number>`(select count(*)::int from leads l where l.form_id = "lead_forms"."id")` })
      .from(leadForms).leftJoin(users, eq(users.id, leadForms.assignedTo)).orderBy(leadForms.createdAt));

/** Creates a form, or changes one when `id` is given. Its public address never changes. */
export async function saveForm(actor: Actor, raw: z.input<typeof FormInput>, id?: string) {
  if (!can(actor.role, "config.manage")) throw new ForbiddenError();
  const input = FormInput.parse(raw);
  await inModule(actor, "leads.view", async (tx, config) => {
    const [before] = id ? await tx.select({ source: leadForms.source, assignedTo: leadForms.assignedTo }).from(leadForms).where(eq(leadForms.id, id)) : [];
    if (id && !before) throw new UserError("That form was deleted.");
    if (input.source !== before?.source && !offered(config.modules.sales.settings.sources).some((s) => s.key === input.source)) throw new UserError("Choose a lead source.");
    if (input.assignedTo !== before?.assignedTo) await assignee(tx, input.assignedTo, "leads.view");
    await ensureVersion(tx, actor); // the database function behind the public page reads the stored version
    if (id) await tx.update(leadForms).set(input).where(eq(leadForms.id, id));
    else await tx.insert(leadForms).values({ tenantId: actor.tenantId, key: newToken(), ...input });
    await writeAudit(tx, actor, id ? "form.updated" : "form.created", { entityType: "form", details: { name: input.name } });
  });
}

export async function setFormEnabled(actor: Actor, id: string, enabled: boolean) {
  if (!can(actor.role, "config.manage")) throw new ForbiddenError();
  await inModule(actor, "leads.view", async (tx) => {
    const [f] = await tx.update(leadForms).set({ enabled }).where(eq(leadForms.id, id)).returning({ name: leadForms.name });
    if (!f) throw new UserError("That form was deleted.");
    await writeAudit(tx, actor, enabled ? "form.enabled" : "form.disabled", { entityType: "form", entityId: id, details: { name: f.name } });
  });
}

// ---------------------------------------------------------------------------- public side
// Visitors aren't signed in. Both calls go through database functions that accept only a live form's key.

const keyShape = /^[A-Za-z0-9_-]{20,64}$/;

export async function publicForm(key: string) {
  if (!keyShape.test(key)) return null;
  const [f] = await unscopedAppDb().execute<{ tenant_id: string; heading: string }>(sql`select tenant_id, heading from app.public_form(${key})`);
  return f ? { tenantId: f.tenant_id, heading: f.heading } : null;
}

export const SubmissionInput = z
  .object({ name: text("your name", 160), email: optionalEmail, phone: optionalPhone, address: optionalText("the address", 400), details: optionalText("your message", 5000) })
  .refine((v) => v.email || v.phone, "Enter an email or a phone number so we can reach you.");

export class TooManyError extends UserError {}

/** One submission from the hosted page, a customer's own website or another system. */
export async function submitForm(key: string, raw: z.input<typeof SubmissionInput>, ip: string | null) {
  const input = SubmissionInput.parse(raw);
  const form = await publicForm(key);
  if (!form) throw new UserError("This form isn't taking requests right now.");
  const allowedNow = (await underLimit(`form:ip:${ip ?? "unknown"}:${key}`, 30, 3600)) && (await underLimit(`form:${key}`, 300, 3600));
  if (!allowedNow) throw new TooManyError("Too many requests just now. Please try again in an hour, or call us.");
  const [r] = await unscopedAppDb().execute<{ ok: boolean }>(sql`select app.capture_lead(${key}, ${input.name}, ${input.email}, ${input.phone}, ${input.address}, ${input.details}) as ok`);
  if (!r?.ok) throw new UserError("This form isn't taking requests right now.");
}
