import "server-only";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenant } from "@/db";
import { ForbiddenError, UserError } from "@/lib/errors";
import { can } from "@/lib/permissions";
import { writeAudit, type Actor } from "./audit";

const { tenantSettings, tenantLogos } = schema;

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
export const isTimezone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const SettingsInput = z.object({
  displayName: z.string().trim().min(2, "Enter your business name.").max(80, "Use a shorter business name."),
  brandColor: z.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, "Choose a brand color."),
  timezone: z.string().refine(isTimezone, "Choose a time zone."),
  supportEmail: z.preprocess(blankToNull, z.email("Enter a valid contact email.").nullable()),
  supportPhone: z.preprocess(blankToNull, z.string().trim().max(40, "That phone number is too long.").nullable()),
});

export async function updateSettings(actor: Actor, input: z.input<typeof SettingsInput>) {
  if (!can(actor.role, "settings.manage")) throw new ForbiddenError();
  const values = SettingsInput.parse(input);
  await withTenant(actor, async (tx) => {
    const [before] = await tx.select().from(tenantSettings);
    if (!before) throw new ForbiddenError();
    const changed = Object.keys(values).filter((k) => before[k as keyof typeof values] !== values[k as keyof typeof values]);
    if (!changed.length) return;
    const rows = await tx.update(tenantSettings).set({ ...values, updatedAt: new Date() }).where(eq(tenantSettings.tenantId, actor.tenantId)).returning({ id: tenantSettings.tenantId });
    if (!rows.length) throw new ForbiddenError();
    await writeAudit(tx, actor, "settings.updated", { details: { changed } });
  });
}

export async function setRequireMfa(actor: Actor, required: boolean, actorHasMfa: boolean) {
  if (!can(actor.role, "settings.security")) throw new ForbiddenError("Only an owner can change this.");
  if (required && !actorHasMfa) throw new UserError("Turn on two-step sign-in for your own account first.");
  await withTenant(actor, async (tx) => {
    const rows = await tx.update(tenantSettings).set({ requireMfa: required, updatedAt: new Date() }).where(eq(tenantSettings.tenantId, actor.tenantId)).returning({ id: tenantSettings.tenantId });
    if (!rows.length) throw new ForbiddenError();
    await writeAudit(tx, actor, "settings.mfa_rule_changed", { details: { required } });
  });
}

/** Goes by the file's own bytes, not the name or type the browser claims. SVG is refused: it can carry scripts. */
export function imageType(b: Buffer) {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export async function setLogo(actor: Actor, bytes: Buffer) {
  if (!can(actor.role, "settings.manage")) throw new ForbiddenError();
  if (!bytes.length) throw new UserError("Choose an image first.");
  if (bytes.length > 512 * 1024) throw new UserError("Use an image under 512 KB.");
  const contentType = imageType(bytes);
  if (!contentType) throw new UserError("Use a PNG, JPEG or WebP image.");
  const values = { contentType, bytes, etag: createHash("sha256").update(bytes).digest("hex").slice(0, 20), updatedAt: new Date() };
  await withTenant(actor, async (tx) => {
    await tx.insert(tenantLogos).values({ tenantId: actor.tenantId, ...values }).onConflictDoUpdate({ target: tenantLogos.tenantId, set: values });
    await writeAudit(tx, actor, "settings.logo_updated");
  });
}

export async function removeLogo(actor: Actor) {
  if (!can(actor.role, "settings.manage")) throw new ForbiddenError();
  await withTenant(actor, async (tx) => {
    const gone = await tx.delete(tenantLogos).where(eq(tenantLogos.tenantId, actor.tenantId)).returning({ id: tenantLogos.tenantId });
    if (gone.length) await writeAudit(tx, actor, "settings.logo_removed");
  });
}
