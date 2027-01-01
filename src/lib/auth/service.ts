import "server-only";
import { and, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { authDb, schema, type Tx } from "@/db";
import type { Role } from "@/db/schema";
import { hashToken, newToken } from "@/lib/crypto";
import { sendEmail } from "@/lib/email";
import { UserError } from "@/lib/errors";
import { workspaceUrl, rootUrl } from "@/lib/hosts";
import { platformName } from "@/lib/brand";
import { hashPassword, passwordProblem, verifyPassword } from "./password";
import { verifyCode } from "./mfa";

const { users, userMfa, sessions, passwordResets, memberships, tenants, tenantSettings, tenantDomains, invitations, platformStaff, auditLog } = schema;

const DAY = 86_400_000;
export const SESSION_DAYS = 30;
const IDLE_DAYS = 7;
const MFA_PENDING_MS = 10 * 60_000;
/** The agency console asks for a fresh sign-in with the second step this often. */
export const PLATFORM_SESSION_MS = 12 * 60 * 60_000;
const ENTERABLE = ["active", "suspended"] as const;

export type Client = { ip: string | null; userAgent: string | null };
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

function audit(tx: Tx, e: { tenantId: string; userId: string; action: string; ip: string | null; details?: Record<string, unknown> }) {
  return tx.insert(auditLog).values({ tenantId: e.tenantId, actorUserId: e.userId, action: e.action, ip: e.ip, details: e.details ?? {} });
}

// ------------------------------------------------------------------ workspaces

export type PublicTenant = { id: string; slug: string; status: "draft" | "active" | "suspended" | "closed"; name: string; color: string; logo: string | null };

/** What a sign-in page may show about a workspace before anyone has signed in. */
export async function findTenant(by: { slug: string } | { hostname: string } | { id: string }): Promise<PublicTenant | null> {
  const match =
    "slug" in by ? eq(tenants.slug, by.slug)
    : "id" in by ? eq(tenants.id, by.id)
    : inArray(tenants.id, authDb().select({ id: tenantDomains.tenantId }).from(tenantDomains).where(and(eq(tenantDomains.hostname, by.hostname), sql`${tenantDomains.verifiedAt} is not null`)));
  const [t] = await authDb()
    .select({ id: tenants.id, slug: tenants.slug, status: tenants.status, name: tenantSettings.displayName, color: tenantSettings.brandColor, logo: schema.tenantLogos.etag })
    .from(tenants)
    .innerJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
    .leftJoin(schema.tenantLogos, eq(schema.tenantLogos.tenantId, tenants.id))
    .where(match);
  return t ?? null;
}

export async function findLogo(tenantId: string) {
  const [logo] = await authDb().select().from(schema.tenantLogos).where(eq(schema.tenantLogos.tenantId, tenantId));
  return logo ?? null;
}

export async function tenantUrl(tenantId: string) {
  const [t] = await authDb()
    .select({ slug: tenants.slug, domain: tenantDomains.hostname })
    .from(tenants)
    .leftJoin(tenantDomains, and(eq(tenantDomains.tenantId, tenants.id), eq(tenantDomains.isPrimary, true), sql`${tenantDomains.verifiedAt} is not null`))
    .where(eq(tenants.id, tenantId));
  return t ? workspaceUrl(t.slug, t.domain) : rootUrl();
}

export async function listWorkspaces(userId: string) {
  return authDb()
    .select({ id: tenants.id, slug: tenants.slug, name: tenantSettings.displayName, role: memberships.role, status: tenants.status })
    .from(memberships)
    .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
    .innerJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), inArray(tenants.status, [...ENTERABLE])))
    .orderBy(tenantSettings.displayName);
}

export async function platformRole(userId: string) {
  const [s] = await authDb().select({ role: platformStaff.role }).from(platformStaff).where(and(eq(platformStaff.userId, userId), isNull(platformStaff.disabledAt)));
  return s?.role ?? null;
}

// -------------------------------------------------------------------- sessions

async function createSession(tx: Tx, s: { userId: string; tenantId: string | null; mfaPending: boolean; mfaVerified?: boolean; client: Client }) {
  const token = newToken();
  const expiresAt = new Date(Date.now() + (s.mfaPending ? MFA_PENDING_MS : SESSION_DAYS * DAY));
  await tx.insert(sessions).values({
    userId: s.userId,
    tokenHash: hashToken(token),
    tenantId: s.tenantId,
    mfaPending: s.mfaPending,
    mfaVerifiedAt: s.mfaVerified ? new Date() : null,
    ip: s.client.ip,
    userAgent: s.client.userAgent?.slice(0, 300),
    expiresAt,
  });
  return { token, expiresAt, mfaPending: s.mfaPending };
}
export type NewSession = Awaited<ReturnType<typeof createSession>>;

export type Session = {
  id: string; userId: string; name: string; email: string; tenantId: string | null;
  mfaPending: boolean; mfaVerifiedAt: Date | null; hasMfa: boolean; createdAt: Date;
};

export async function resolveSession(token: string): Promise<Session | null> {
  const [s] = await authDb()
    .select({
      id: sessions.id, userId: sessions.userId, name: users.name, email: users.email, tenantId: sessions.tenantId,
      mfaPending: sessions.mfaPending, mfaVerifiedAt: sessions.mfaVerifiedAt, hasMfa: sql<boolean>`${userMfa.enabledAt} is not null`,
      createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(userMfa, eq(userMfa.userId, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, sql`now()`), gt(sessions.lastSeenAt, new Date(Date.now() - IDLE_DAYS * DAY)), isNull(users.disabledAt)));
  if (!s) return null;
  const { lastSeenAt, ...session } = s;
  if (Date.now() - lastSeenAt.getTime() > 5 * 60_000) await authDb().update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, s.id));
  return session;
}

export const endSession = (id: string) => authDb().delete(sessions).where(eq(sessions.id, id));

export const listSessions = (userId: string) =>
  authDb()
    .select({ id: sessions.id, ip: sessions.ip, userAgent: sessions.userAgent, createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), eq(sessions.mfaPending, false), gt(sessions.expiresAt, sql`now()`)))
    .orderBy(sql`${sessions.lastSeenAt} desc`);

export const endOtherSessions = (userId: string, keepId: string) => authDb().delete(sessions).where(and(eq(sessions.userId, userId), ne(sessions.id, keepId)));

// --------------------------------------------------------------------- sign in

const BAD_LOGIN = "That email and password don't match.";

/** `tenantId` is the workspace whose address the person is signing in at, or null on the main address. */
export async function signIn(input: { email: string; password: string; tenantId: string | null; client: Client }): Promise<NewSession> {
  const [user] = await authDb()
    .select({ id: users.id, hash: users.passwordHash, disabledAt: users.disabledAt, mfa: userMfa.enabledAt })
    .from(users)
    .leftJoin(userMfa, eq(userMfa.userId, users.id))
    .where(eq(users.email, normalizeEmail(input.email)));
  const ok = await verifyPassword(input.password, user?.hash ?? null);
  if (!user || !ok || user.disabledAt) throw new UserError(BAD_LOGIN);
  const workspaces = await listWorkspaces(user.id);
  let tenantId = input.tenantId;
  if (tenantId) {
    // Same answer as a wrong password, so one business can't probe who works at another.
    if (!workspaces.some((w) => w.id === tenantId)) throw new UserError(BAD_LOGIN);
  } else {
    const staff = await platformRole(user.id);
    if (!workspaces.length && !staff) throw new UserError("Your account isn't part of an open workspace. Ask your administrator.");
    if (workspaces.length === 1 && !staff) tenantId = workspaces[0]!.id;
  }
  return authDb().transaction(async (tx) => {
    if (tenantId && !user.mfa) await audit(tx, { tenantId, userId: user.id, action: "auth.signed_in", ip: input.client.ip });
    return createSession(tx, { userId: user.id, tenantId, mfaPending: !!user.mfa, client: input.client });
  });
}

/** Replaces the pending session with a full one under a new token. */
export async function completeMfa(pending: Session, code: string, client: Client): Promise<NewSession> {
  if (!pending.mfaPending) throw new UserError("Sign in again.");
  const method = await verifyCode(pending.userId, code);
  if (!method) throw new UserError("That code isn't right, or it was already used.");
  return authDb().transaction(async (tx) => {
    const removed = await tx.delete(sessions).where(eq(sessions.id, pending.id)).returning({ id: sessions.id });
    if (!removed.length) throw new UserError("Sign in again.");
    if (pending.tenantId) await audit(tx, { tenantId: pending.tenantId, userId: pending.userId, action: "auth.signed_in", ip: client.ip, details: { second_step: method } });
    return createSession(tx, { userId: pending.userId, tenantId: pending.tenantId, mfaPending: false, mfaVerified: true, client });
  });
}

export async function chooseWorkspace(session: Session, tenantId: string) {
  if (session.mfaPending || !(await listWorkspaces(session.userId)).some((w) => w.id === tenantId)) throw new UserError("That workspace isn't available to you.");
  await authDb().update(sessions).set({ tenantId }).where(eq(sessions.id, session.id));
}

// ------------------------------------------------------------------- passwords

export async function checkPassword(userId: string, password: string) {
  const [u] = await authDb().select({ hash: users.passwordHash }).from(users).where(eq(users.id, userId));
  if (!(await verifyPassword(password, u?.hash ?? null))) throw new UserError("Your current password isn't right.");
}

export async function changePassword(session: Session, current: string, next: string) {
  await checkPassword(session.userId, current);
  const problem = passwordProblem(next, session.email);
  if (problem) throw new UserError(problem);
  const passwordHash = await hashPassword(next);
  await authDb().transaction(async (tx) => {
    await tx.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, session.userId));
    await tx.delete(sessions).where(and(eq(sessions.userId, session.userId), ne(sessions.id, session.id)));
    await tx.update(passwordResets).set({ usedAt: new Date() }).where(and(eq(passwordResets.userId, session.userId), isNull(passwordResets.usedAt)));
  });
}

/** A one-hour, single-use link, or null when there is no such account. */
export async function createResetLink(email: string, baseUrl: string) {
  const [user] = await authDb().select({ id: users.id, email: users.email }).from(users).where(and(eq(users.email, normalizeEmail(email)), isNull(users.disabledAt)));
  if (!user) return null;
  const token = newToken();
  await authDb().transaction(async (tx) => {
    await tx.update(passwordResets).set({ usedAt: new Date() }).where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)));
    await tx.insert(passwordResets).values({ userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60 * 60_000) });
  });
  return { url: `${baseUrl}/reset-password/${token}`, email: user.email, token };
}

export async function emailResetLink(email: string, tenant: PublicTenant | null) {
  const link = await createResetLink(email, tenant ? await tenantUrl(tenant.id) : rootUrl());
  if (!link) return;
  const name = tenant?.name ?? platformName();
  await sendEmail(
    { to: link.email, fromName: name, subject: `Reset your ${name} password`, text: `Use this link to choose a new password. It works once and expires in 1 hour.\n\n${link.url}\n\nIf you didn't ask for this, ignore this email. Your password hasn't changed.` },
    `reset-${hashToken(link.token).slice(0, 32)}`,
  );
}

const openReset = (token: string) => and(eq(passwordResets.tokenHash, hashToken(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, sql`now()`));

export async function resetLinkWorks(token: string) {
  return (await authDb().select({ id: passwordResets.id }).from(passwordResets).where(openReset(token))).length > 0;
}

/** Sets the password and signs the person out everywhere. Two-step sign-in stays on. */
export async function resetPassword(token: string, password: string) {
  const expired = "This link has expired or was already used. Ask for a new one.";
  const [row] = await authDb().select({ userId: passwordResets.userId, email: users.email }).from(passwordResets).innerJoin(users, eq(users.id, passwordResets.userId)).where(openReset(token));
  if (!row) throw new UserError(expired);
  const problem = passwordProblem(password, row.email);
  if (problem) throw new UserError(problem);
  const passwordHash = await hashPassword(password);
  await authDb().transaction(async (tx) => {
    const claimed = await tx.update(passwordResets).set({ usedAt: new Date() }).where(openReset(token)).returning({ id: passwordResets.id });
    if (!claimed.length) throw new UserError(expired);
    await tx.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, row.userId));
    await tx.delete(sessions).where(eq(sessions.userId, row.userId));
  });
}

// ------------------------------------------------------------------ invitations

export async function findInvitation(token: string) {
  const [inv] = await authDb()
    .select({ id: invitations.id, tenantId: invitations.tenantId, email: invitations.email, role: invitations.role, workspace: tenantSettings.displayName, hasAccount: sql<boolean>`${users.id} is not null` })
    .from(invitations)
    .innerJoin(tenants, and(eq(tenants.id, invitations.tenantId), eq(tenants.status, "active")))
    .innerJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
    .leftJoin(users, eq(users.email, invitations.email))
    .where(and(eq(invitations.tokenHash, hashToken(token)), isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, sql`now()`)));
  return inv ?? null;
}

/** Joins the workspace. Someone who already has an account proves it with its password. */
export async function acceptInvitation(token: string, input: { name: string; password: string; client: Client }): Promise<NewSession> {
  const gone = "This invitation is no longer valid. Ask for a new one.";
  const inv = await findInvitation(token);
  if (!inv) throw new UserError(gone);
  const [existing] = await authDb()
    .select({ id: users.id, hash: users.passwordHash, disabledAt: users.disabledAt, mfa: userMfa.enabledAt })
    .from(users).leftJoin(userMfa, eq(userMfa.userId, users.id)).where(eq(users.email, inv.email));
  let passwordHash = "";
  if (existing) {
    if (!(await verifyPassword(input.password, existing.hash)) || existing.disabledAt) throw new UserError("You already have an account with this email. Enter its password to join.");
  } else {
    if (!input.name.trim()) throw new UserError("Enter your name.");
    const problem = passwordProblem(input.password, inv.email);
    if (problem) throw new UserError(problem);
    passwordHash = await hashPassword(input.password);
  }
  return authDb().transaction(async (tx) => {
    const [claimed] = await tx
      .update(invitations).set({ acceptedAt: new Date() })
      .where(and(eq(invitations.id, inv.id), isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, sql`now()`)))
      .returning({ role: invitations.role });
    if (!claimed) throw new UserError(gone);
    const userId = existing?.id ?? (await tx.insert(users).values({ email: inv.email, name: input.name.trim().slice(0, 120), passwordHash }).returning({ id: users.id }))[0]!.id;
    // Someone who was deactivated comes back with the invited role; an active member keeps theirs.
    await tx.insert(memberships).values({ tenantId: inv.tenantId, userId, role: claimed.role as Role })
      .onConflictDoUpdate({ target: [memberships.tenantId, memberships.userId], set: { role: claimed.role, status: "active" }, setWhere: eq(memberships.status, "deactivated") });
    await audit(tx, { tenantId: inv.tenantId, userId, action: "team.joined", ip: input.client.ip, details: { role: claimed.role } });
    return createSession(tx, { userId, tenantId: inv.tenantId, mfaPending: !!existing?.mfa, client: input.client });
  });
}
