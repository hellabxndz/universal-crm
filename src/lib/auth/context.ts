import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { schema, withTenant } from "@/db";
import { ForbiddenError, UserError } from "@/lib/errors";
import { classifyHost } from "@/lib/hosts";
import { readConfig } from "@/lib/modules/config";
import { moduleOn } from "@/lib/modules/registry";
import { can, type Permission } from "@/lib/permissions";
import type { PlatformActor } from "@/lib/platform/service";
import type { Actor } from "@/lib/workspace/audit";
import { findTenant, platformRole, PLATFORM_SESSION_MS, resolveSession, type Client, type NewSession, type PublicTenant, type Session } from "./service";

const PROD = process.env.NODE_ENV === "production";
// __Host- makes browsers refuse the cookie unless it is Secure and tied to this exact host, so one
// workspace's address can't set or read another's.
export const SESSION_COOKIE = PROD ? "__Host-session" : "session";

export async function setSessionCookie(s: NewSession) {
  (await cookies()).set(SESSION_COOKIE, s.token, { httpOnly: true, sameSite: "lax", secure: PROD, path: "/", expires: s.expiresAt });
}
export const clearSessionCookie = async () => void (await cookies()).set(SESSION_COOKIE, "", { httpOnly: true, sameSite: "lax", secure: PROD, path: "/", maxAge: 0 });

export const getClient = async (): Promise<Client> => {
  const h = await headers();
  // Vercel overwrites these headers. Behind another proxy, make sure it does too (docs/OPERATIONS.md).
  return { ip: h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: h.get("user-agent") };
};

/** The workspace this address belongs to; null on the main address; 404 for an address we don't serve. */
export const getHostTenant = cache(async (): Promise<PublicTenant | null> => {
  const host = classifyHost((await headers()).get("host") ?? "");
  if (host.kind === "root") return null;
  const tenant = await findTenant(host.kind === "slug" ? { slug: host.slug } : { hostname: host.hostname });
  if (!tenant || tenant.status === "closed") notFound();
  return tenant;
});

export const getSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? resolveSession(token) : null;
});

export async function requireSession() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.mfaPending) redirect("/login/verify");
  return session;
}

/** Membership is read through row-level security on every request, so losing access is immediate. */
export const getMember = cache(async () => {
  const session = await getSession();
  const host = await getHostTenant();
  const tenantId = host?.id ?? session?.tenantId;
  // A session belongs to the workspace it was opened in, whatever address it is presented at.
  if (!session || session.mfaPending || !tenantId || session.tenantId !== tenantId) return null;
  return withTenant({ tenantId, userId: session.userId }, async (tx) => {
    const { memberships, tenants, tenantSettings, tenantLogos, configVersions } = schema;
    const [row] = await tx
      .select({
        role: memberships.role, legalName: tenants.legalName, status: tenants.status, statusReason: tenants.statusReason, industry: tenants.industry, slug: tenants.slug,
        settings: tenantSettings, logo: tenantLogos.etag, document: configVersions.document,
      })
      .from(memberships)
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .innerJoin(tenantSettings, eq(tenantSettings.tenantId, memberships.tenantId))
      .leftJoin(tenantLogos, eq(tenantLogos.tenantId, memberships.tenantId))
      .leftJoin(configVersions, and(eq(configVersions.tenantId, memberships.tenantId), eq(configVersions.version, tenantSettings.configVersion)))
      .where(eq(memberships.userId, session.userId));
    if (!row) return null;
    const { document, ...rest } = row;
    return { session, tenantId, ...rest, config: readConfig(document) };
  });
});
export type Member = NonNullable<Awaited<ReturnType<typeof getMember>>>;

/** Their role allows it and the feature is turned on for this workspace. */
export const allowed = (m: Member, p: Permission) => can(m.role, p) && moduleOn(m.config, p);

/** For workspace pages and actions. Without `permission`, any active member. */
export async function requireMember(permission?: Permission): Promise<Member> {
  const session = await requireSession();
  const member = await getMember();
  if (!member) redirect((await getHostTenant()) ? "/login" : "/workspaces");
  if (member.settings.requireMfa && !session.hasMfa) redirect("/account?setup=required");
  if (permission && !allowed(member, permission)) throw new ForbiddenError();
  return member;
}

/** For pages: hides what the person may not see instead of showing an error. */
export async function requirePage(permission: Permission) {
  const member = await requireMember();
  if (!allowed(member, permission)) notFound();
  return member;
}

/** For actions that change something. */
export async function requireActor(permission: Permission): Promise<Actor & { member: Member }> {
  const member = await requireMember(permission);
  if (member.status !== "active") throw new UserError("This workspace is read-only right now, so nothing was changed.");
  return { tenantId: member.tenantId, userId: member.session.userId, role: member.role, ip: (await getClient()).ip, member };
}
export const readerOf = (m: Member): Actor => ({ tenantId: m.tenantId, userId: m.session.userId, role: m.role, ip: null });

/** The agency console: main address only, agency staff only, second step passed recently. */
export async function requirePlatform(): Promise<PlatformActor & { session: Session }> {
  if (await getHostTenant()) notFound();
  const session = await requireSession();
  const role = await platformRole(session.userId);
  if (!role) notFound();
  if (!session.hasMfa) redirect("/account?setup=required");
  if (!session.mfaVerifiedAt || Date.now() - session.mfaVerifiedAt.getTime() > PLATFORM_SESSION_MS) redirect("/login?again=1");
  return { userId: session.userId, role, session };
}
