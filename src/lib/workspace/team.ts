import "server-only";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { CHECK_VIOLATION, pgErrorCode, schema, withTenant, type Tx } from "@/db";
import type { Role } from "@/db/schema";
import { hashToken, newToken } from "@/lib/crypto";
import { sendEmail } from "@/lib/email";
import { ForbiddenError, UserError } from "@/lib/errors";
import { canManageRole, ROLE_INFO } from "@/lib/permissions";
import { normalizeEmail, tenantUrl } from "@/lib/auth/service";
import { writeAudit, type Actor } from "./audit";

const { memberships, users, invitations, tenantSettings } = schema;
const INVITE_DAYS = 7;

export const listTeam = (actor: Actor) =>
  withTenant(actor, (tx) =>
    tx
      .select({ id: memberships.id, userId: users.id, name: users.name, email: users.email, role: memberships.role, status: memberships.status, joinedAt: memberships.createdAt })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .orderBy(memberships.status, users.name),
  );

const isOpen = and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt));

/** Empty for anyone who isn't an owner or administrator; the database decides. */
export const listOpenInvitations = (actor: Actor) =>
  withTenant(actor, (tx) =>
    tx
      .select({ id: invitations.id, email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt })
      .from(invitations).where(and(isOpen, gt(invitations.expiresAt, sql`now()`))).orderBy(invitations.createdAt),
  );

export type InviteResult = { url: string; emailed: boolean };

/** Inviting the same address again replaces the earlier link. */
export async function invite(actor: Actor, input: { email: string; role: Role }): Promise<InviteResult> {
  if (!canManageRole(actor.role, input.role)) throw new ForbiddenError();
  const email = normalizeEmail(input.email);
  const token = newToken();
  const workspace = await withTenant(actor, async (tx) => {
    const [member] = await tx.select({ id: memberships.id }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(users.email, email), eq(memberships.status, "active")));
    if (member) throw new UserError("That person is already on your team.");
    await tx.update(invitations).set({ revokedAt: new Date() }).where(and(eq(invitations.email, email), isOpen));
    await tx.insert(invitations).values({ tenantId: actor.tenantId, email, role: input.role, tokenHash: hashToken(token), invitedBy: actor.userId, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) });
    await writeAudit(tx, actor, "team.invited", { details: { email, role: input.role } });
    const [s] = await tx.select({ name: tenantSettings.displayName }).from(tenantSettings);
    return s!.name;
  });
  return deliverInvitation({ tenantId: actor.tenantId, workspace, email, role: input.role, token });
}

export async function deliverInvitation(i: { tenantId: string; workspace: string; email: string; role: Role; token: string }): Promise<InviteResult> {
  const url = `${await tenantUrl(i.tenantId)}/invite/${i.token}`;
  const r = await sendEmail(
    { to: i.email, fromName: i.workspace, subject: `You're invited to ${i.workspace}`, text: `You've been invited to join ${i.workspace} as ${ROLE_INFO[i.role].label}.\n\nAccept within ${INVITE_DAYS} days:\n${url}` },
    `invite-${hashToken(i.token).slice(0, 32)}`,
  );
  return { url, emailed: r.sent };
}

export async function revokeInvitation(actor: Actor, id: string) {
  await withTenant(actor, async (tx) => {
    const [inv] = await tx.select({ role: invitations.role }).from(invitations).where(and(eq(invitations.id, id), isOpen));
    if (!inv) throw new UserError("That invitation is no longer open.");
    if (!canManageRole(actor.role, inv.role)) throw new ForbiddenError();
    const [row] = await tx.update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.id, id)).returning({ email: invitations.email });
    await writeAudit(tx, actor, "team.invitation_cancelled", { details: { email: row?.email } });
  });
}

async function changeMember(actor: Actor, membershipId: string, set: { role?: Role; status?: "active" | "deactivated" }, action: string) {
  if (set.role && !canManageRole(actor.role, set.role)) throw new ForbiddenError();
  try {
    await withTenant(actor, async (tx: Tx) => {
      const [m] = await tx
        .select({ userId: memberships.userId, role: memberships.role, name: users.name })
        .from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.id, membershipId));
      if (!m) throw new UserError("That person isn't on your team.");
      if (m.userId === actor.userId) throw new UserError("You can't change your own access. Ask another owner or administrator.");
      if (!canManageRole(actor.role, m.role)) throw new ForbiddenError("Only an owner can change an owner.");
      const changed = await tx.update(memberships).set({ ...set, updatedAt: sql`now()` }).where(eq(memberships.id, membershipId)).returning({ id: memberships.id });
      if (!changed.length) throw new ForbiddenError();
      await writeAudit(tx, actor, action, { entityType: "membership", entityId: membershipId, details: { name: m.name, from: m.role, ...set } });
    });
  } catch (e) {
    if (pgErrorCode(e) === CHECK_VIOLATION) throw new UserError("A workspace needs at least one active owner.");
    throw e;
  }
}

export const changeRole = (actor: Actor, id: string, role: Role) => changeMember(actor, id, { role }, "team.role_changed");
/** Takes effect on the person's next request: every request re-checks membership. */
export const deactivate = (actor: Actor, id: string) => changeMember(actor, id, { status: "deactivated" }, "team.deactivated");
export const reactivate = (actor: Actor, id: string) => changeMember(actor, id, { status: "active" }, "team.reactivated");
