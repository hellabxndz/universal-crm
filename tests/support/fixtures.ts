import postgres from "postgres";
import type { Role } from "@/db/schema";
import { acceptInvitation, resolveSession, signIn } from "@/lib/auth/service";
import { createWorkspace, inviteOwner, setWorkspaceStatus, type PlatformActor } from "@/lib/platform/service";
import { invite } from "@/lib/workspace/team";
import type { Actor } from "@/lib/workspace/audit";

/** Owner connection, for arranging and checking state from outside the app's own rules. */
export const owner = postgres(process.env.DATABASE_OWNER_URL!, { max: 2, onnotice: () => {} });
export const PASSWORD = "violet-harbor-lantern";
export const client = { ip: "203.0.113.5", userAgent: "vitest" };

let n = 0;
export const uniq = (p: string) => `${p}${process.pid.toString(36)}${Date.now().toString(36)}${++n}`;
export const tokenOf = (url: string) => url.split("/").pop()!;

export async function makeStaff(role: "admin" | "staff" = "admin"): Promise<PlatformActor> {
  const email = `${uniq("staff")}@agency.test`;
  const [u] = await owner`insert into users (email, name) values (${email}, 'Agency Person') returning id`;
  await owner`insert into platform_staff (user_id, role) values (${u!.id}, ${role})`;
  return { userId: u!.id, role };
}

export type Person = Actor & { email: string };

async function join(url: string, tenantId: string, email: string, name: string, role: Role): Promise<Person> {
  const s = await acceptInvitation(tokenOf(url), { name, password: PASSWORD, client });
  const session = await resolveSession(s.token);
  return { tenantId, userId: session!.userId, role, ip: null, email };
}

/** A live workspace with its owner, created the way the agency creates one. */
export async function makeWorkspace(name = "Acme") {
  const staff = await makeStaff();
  const slug = uniq("ws-");
  const tenantId = await createWorkspace(staff, { legalName: `${name} LLC`, slug, industry: "general", timezone: "America/New_York" });
  await setWorkspaceStatus(staff, tenantId, "active");
  const email = `${uniq("owner")}@biz.test`;
  const person = await join((await inviteOwner(staff, tenantId, email)).url, tenantId, email, `${name} Owner`, "owner");
  return { staff, slug, tenantId, owner: person };
}

export async function addMember(by: Actor, role: Role): Promise<Person> {
  const email = `${uniq(role)}@biz.test`;
  return join((await invite(by, { email, role })).url, by.tenantId, email, `The ${role}`, role);
}

export const signInAt = (email: string, tenantId: string | null, password = PASSWORD) => signIn({ email, password, tenantId, client });

/** The database's own message; drizzle wraps it. */
export async function dbError(p: Promise<unknown>) {
  try {
    await p;
    return "no error";
  } catch (e) {
    return String((e as { cause?: Error }).cause?.message ?? e);
  }
}
