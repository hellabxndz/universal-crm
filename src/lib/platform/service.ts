import "server-only";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { pgErrorCode, platformDb, schema, UNIQUE_VIOLATION, type Tx } from "@/db";
import type { TenantStatus } from "@/db/schema";
import { hashToken, newToken } from "@/lib/crypto";
import { ForbiddenError, UserError } from "@/lib/errors";
import { slugProblem } from "@/lib/hosts";
import { normalizeEmail } from "@/lib/auth/service";
import { deliverInvitation } from "@/lib/workspace/team";
import { defaultConfig } from "@/lib/modules/registry";
import { isTimezone } from "@/lib/workspace/settings";

const { tenants, tenantSettings, platformAuditLog, auditLog, memberships, users, invitations, configVersions } = schema;

/** Agency staff with a verified second step. Built only by requirePlatform in src/lib/auth/context.ts. */
export type PlatformActor = { userId: string; role: "admin" | "staff" };

async function record(tx: Tx, actor: PlatformActor, tenantId: string, action: string, details: Record<string, unknown> = {}) {
  await tx.insert(platformAuditLog).values({ actorUserId: actor.userId, tenantId, action, details });
  await tx.insert(auditLog).values({ tenantId, actorUserId: actor.userId, actorKind: "agency", action, details });
}

export const INDUSTRIES = {
  general: "General services", hvac: "HVAC", roofing: "Roofing", plumbing: "Plumbing", junk_removal: "Junk removal",
  landscaping: "Landscaping", construction: "Construction", automotive: "Automotive",
} as const;

export const WorkspaceInput = z.object({
  legalName: z.string().trim().min(2, "Enter the customer's business name.").max(160, "Use a shorter business name."),
  displayName: z.string().trim().max(80, "Use a shorter display name.").optional(),
  slug: z.string().trim().toLowerCase(),
  industry: z.enum(Object.keys(INDUSTRIES) as [keyof typeof INDUSTRIES]),
  timezone: z.string().refine(isTimezone, "Choose a time zone."),
});

/** New workspaces start as drafts: nobody from the customer can enter until an agency admin approves it. */
export async function createWorkspace(actor: PlatformActor, raw: z.input<typeof WorkspaceInput>) {
  const input = WorkspaceInput.parse(raw);
  const problem = slugProblem(input.slug);
  if (problem) throw new UserError(problem);
  try {
    return await platformDb().transaction(async (tx) => {
      const [t] = await tx.insert(tenants).values({ slug: input.slug, legalName: input.legalName, industry: input.industry, createdBy: actor.userId }).returning({ id: tenants.id });
      await tx.insert(tenantSettings).values({ tenantId: t!.id, displayName: input.displayName || input.legalName.slice(0, 80), timezone: input.timezone });
      await tx.insert(configVersions).values({ tenantId: t!.id, version: 1, document: defaultConfig(), source: "setup", summary: "Starting setup", createdBy: actor.userId });
      await tx.update(tenantSettings).set({ configVersion: 1 }).where(eq(tenantSettings.tenantId, t!.id));
      await record(tx, actor, t!.id, "workspace.created", { slug: input.slug, industry: input.industry });
      return t!.id;
    });
  } catch (e) {
    if (pgErrorCode(e) === UNIQUE_VIOLATION) throw new UserError("That address is already taken. Choose another.");
    throw e;
  }
}

const TRANSITIONS: Record<TenantStatus, readonly TenantStatus[]> = {
  draft: ["active"],
  active: ["suspended"],
  suspended: ["active"],
  closed: [],
};

/**
 * Suspension is read-only, never a lockout: members keep reading their records, nothing is deleted, and
 * lifting it restores everything. It needs a reason and the date the customer was given notice.
 */
export async function setWorkspaceStatus(actor: PlatformActor, tenantId: string, next: "active" | "suspended", why: { reason?: string; noticeOn?: string } = {}) {
  if (actor.role !== "admin") throw new ForbiddenError("Only an agency administrator can do this.");
  const reason = why.reason?.trim() || null;
  const noticeOn = why.noticeOn || null;
  if (next === "suspended") {
    if (!reason) throw new UserError("Say why you're suspending this workspace. The customer sees the reason.");
    if (!noticeOn || !/^\d{4}-\d{2}-\d{2}$/.test(noticeOn) || Number.isNaN(Date.parse(noticeOn))) throw new UserError("Enter the date the customer was given notice.");
    if (Date.parse(noticeOn) > Date.now() + 14 * 3_600_000) throw new UserError("The notice date can't be in the future.");
  }
  await platformDb().transaction(async (tx) => {
    const [t] = await tx.select({ status: tenants.status }).from(tenants).where(eq(tenants.id, tenantId)).for("update");
    if (!t || !TRANSITIONS[t.status].includes(next)) throw new UserError("This workspace has changed. Reload the page.");
    await tx
      .update(tenants)
      .set({ status: next, statusChangedAt: new Date(), statusReason: next === "suspended" ? reason : null, statusNoticeOn: next === "suspended" ? noticeOn : null, ...(t.status === "draft" ? { activatedBy: actor.userId } : {}) })
      .where(eq(tenants.id, tenantId));
    const action = next === "suspended" ? "workspace.suspended" : t.status === "draft" ? "workspace.activated" : "workspace.restored";
    await record(tx, actor, tenantId, action, next === "suspended" ? { reason, notice_on: noticeOn } : {});
  });
}

export async function inviteOwner(actor: PlatformActor, tenantId: string, rawEmail: string) {
  const email = z.email("Enter a valid email.").parse(normalizeEmail(rawEmail));
  const token = newToken();
  const workspace = await platformDb().transaction(async (tx) => {
    const [t] = await tx.select({ status: tenants.status, name: tenantSettings.displayName }).from(tenants).innerJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id)).where(eq(tenants.id, tenantId));
    if (t?.status !== "active") throw new UserError("Activate the workspace before inviting its owner.");
    await tx.update(invitations).set({ revokedAt: new Date() }).where(and(eq(invitations.tenantId, tenantId), eq(invitations.email, email), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
    try {
      await tx.insert(invitations).values({ tenantId, email, role: "owner", tokenHash: hashToken(token), invitedBy: actor.userId, expiresAt: new Date(Date.now() + 7 * 86_400_000) });
    } catch (e) {
      if (pgErrorCode(e) === UNIQUE_VIOLATION) throw new UserError("That person already has an open invitation from the customer's team.");
      throw e;
    }
    await record(tx, actor, tenantId, "workspace.owner_invited", { email });
    return t.name;
  });
  return deliverInvitation({ tenantId, workspace, email, role: "owner", token });
}

export const listTenants = () =>
  platformDb()
    .select({
      id: tenants.id, slug: tenants.slug, name: tenants.legalName, industry: tenants.industry, status: tenants.status, createdAt: tenants.createdAt,
      people: sql<number>`(select count(*)::int from ${memberships} m where m.tenant_id = "tenants"."id" and m.status = 'active')`,
    })
    .from(tenants)
    .orderBy(tenants.legalName);

export async function getTenant(id: string) {
  const db = platformDb();
  const [tenant] = await db.select({ tenant: tenants, settings: tenantSettings }).from(tenants).innerJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id)).where(eq(tenants.id, id));
  if (!tenant) return null;
  const [owners, pending, activity] = await Promise.all([
    db.select({ name: users.name, email: users.email }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.tenantId, id), eq(memberships.role, "owner"), eq(memberships.status, "active"))),
    db.select({ email: invitations.email, expiresAt: invitations.expiresAt }).from(invitations).where(and(eq(invitations.tenantId, id), eq(invitations.role, "owner"), isNull(invitations.acceptedAt), isNull(invitations.revokedAt), sql`${invitations.expiresAt} > now()`)),
    db.select({ id: platformAuditLog.id, action: platformAuditLog.action, details: platformAuditLog.details, at: platformAuditLog.createdAt, who: users.name }).from(platformAuditLog).leftJoin(users, eq(users.id, platformAuditLog.actorUserId)).where(eq(platformAuditLog.tenantId, id)).orderBy(desc(platformAuditLog.id)).limit(30),
  ]);
  return { ...tenant, owners, pending, activity };
}
