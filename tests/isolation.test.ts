import { eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { platformDb, schema, unscopedAppDb, withTenant } from "@/db";
import { listActivity } from "@/lib/workspace/audit";
import { updateSettings } from "@/lib/workspace/settings";
import { changeRole, deactivate, invite, listOpenInvitations, listTeam, revokeInvitation } from "@/lib/workspace/team";
import { addMember, dbError, makeWorkspace, owner } from "./support/fixtures";

const { memberships, invitations, tenantSettings, auditLog, tenants, users } = schema;
type W = Awaited<ReturnType<typeof makeWorkspace>>;
let a: W, b: W;
let bTech: Awaited<ReturnType<typeof addMember>>;

beforeAll(async () => {
  a = await makeWorkspace("Alpha");
  b = await makeWorkspace("Bravo");
  bTech = await addMember(b.owner, "technician");
  await invite(b.owner, { email: "pending@bravo.test", role: "sales" });
  // A stand-in for the business tables later phases add, protected the same way they will be.
  await owner.unsafe(`
    drop table if exists widgets;
    create table widgets (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants, name text not null, unique (tenant_id, id));
    select app.protect_tenant_table('widgets');`);
  await owner`insert into widgets (tenant_id, name) values (${a.tenantId}, 'alpha widget'), (${b.tenantId}, 'bravo widget')`;
  return async () => void (await owner`drop table widgets`);
});

/** Someone at Alpha, with the workspace id swapped for Bravo's: what a tampered request or a bug would do. */
const forged = () => ({ ...a.owner, tenantId: b.tenantId });

describe("a person from another workspace", () => {
  it("sees nothing, even with a forged workspace id and no WHERE clause", async () => {
    for (const table of [tenants, tenantSettings, memberships, users, schema.tenantLogos, auditLog]) {
      expect(await withTenant(forged(), (tx) => tx.select({ x: sql`1` }).from(table))).toEqual([]);
    }
    expect(await withTenant(forged(), (tx) => tx.execute(sql`select * from widgets`))).toHaveLength(0);
    expect(await listTeam(forged())).toEqual([]);
    expect(await listActivity(forged())).toEqual([]);
    expect(await listOpenInvitations(forged())).toEqual([]);
  });

  it("can't read the other workspace from inside their own", async () => {
    await withTenant(a.owner, async (tx) => {
      expect(await tx.select({ id: memberships.id }).from(memberships).where(eq(memberships.tenantId, b.tenantId))).toEqual([]);
      expect(await tx.select({ id: users.id }).from(users).where(eq(users.id, b.owner.userId))).toEqual([]);
      expect((await tx.execute<{ name: string }>(sql`select name from widgets`)).map((w) => w.name)).toEqual(["alpha widget"]);
      expect((await tx.execute<{ n: number }>(sql`select count(*)::int as n from tenants`))[0]!.n).toBe(1);
    });
  });

  it("can't insert into it", async () => {
    const insert = (scope: typeof a.owner, tenantId: string) => dbError(withTenant(scope, (tx) => tx.execute(sql`insert into widgets (tenant_id, name) values (${tenantId}, 'planted')`)));
    expect(await insert(a.owner, b.tenantId)).toMatch(/row-level security/);
    expect(await insert(forged(), b.tenantId)).toMatch(/row-level security/);
    await expect(invite(forged(), { email: "mole@alpha.test", role: "owner" })).rejects.toThrow();
    expect(await owner`select 1 from invitations where email = 'mole@alpha.test'`).toHaveLength(0);
  });

  it("can't update or delete its rows, or move rows across", async () => {
    await withTenant(a.owner, async (tx) => {
      expect(await tx.execute(sql`update widgets set name = 'x' where tenant_id = ${b.tenantId} returning id`)).toHaveLength(0);
      expect(await tx.execute(sql`delete from widgets where tenant_id = ${b.tenantId} returning id`)).toHaveLength(0);
    });
    expect(await dbError(withTenant(a.owner, (tx) => tx.execute(sql`update widgets set tenant_id = ${b.tenantId}`)))).toMatch(/row-level security/);
    expect(await owner`select name from widgets where tenant_id = ${b.tenantId}`).toMatchObject([{ name: "bravo widget" }]);
  });

  it("can't act on its records by id", async () => {
    const [m] = await owner`select id from memberships where tenant_id = ${b.tenantId} and user_id = ${bTech.userId}`;
    const [i] = await owner`select id from invitations where tenant_id = ${b.tenantId} and email = 'pending@bravo.test'`;
    for (const actor of [a.owner, forged()]) {
      await expect(changeRole(actor, m!.id, "admin")).rejects.toThrow("isn't on your team");
      await expect(deactivate(actor, m!.id)).rejects.toThrow("isn't on your team");
      await expect(revokeInvitation(actor, i!.id)).rejects.toThrow("no longer open");
    }
    await expect(updateSettings(forged(), { displayName: "Hijacked", brandColor: "#000000", timezone: "UTC", supportEmail: "", supportPhone: "" })).rejects.toThrow();
    expect(await owner`select m.role, m.status, s.display_name from memberships m join tenant_settings s using (tenant_id) where m.id = ${m!.id}`).toMatchObject([{ role: "technician", status: "active", display_name: "Bravo LLC" }]);
  });

  it("can't write into its activity log or sign someone else's name", async () => {
    expect(await dbError(withTenant(a.owner, (tx) => tx.insert(auditLog).values({ tenantId: b.tenantId, actorUserId: a.owner.userId, action: "fake" })))).toMatch(/row-level security/);
    expect(await dbError(withTenant(a.owner, (tx) => tx.insert(auditLog).values({ tenantId: a.tenantId, actorUserId: b.owner.userId, action: "fake" })))).toMatch(/row-level security/);
  });
});

describe("scope", () => {
  it("doesn't leak between pooled connections", async () => {
    await withTenant(b.owner, (tx) => tx.execute(sql`select 1`));
    const rows = await Promise.all(Array.from({ length: 25 }, () => unscopedAppDb().select({ id: tenants.id }).from(tenants)));
    expect(rows.flat()).toEqual([]);
  });

  it("holds under concurrent requests from both workspaces", async () => {
    const seen = await Promise.all(
      Array.from({ length: 60 }, async (_, i) => {
        const w = i % 2 ? a : b;
        const r = await withTenant(w.owner, (tx) => tx.execute<{ tenant_id: string }>(sql`select tenant_id, pg_sleep(0.002) from widgets`));
        return r.length === 1 && r[0]!.tenant_id === w.tenantId;
      }),
    );
    expect(seen.every(Boolean)).toBe(true);
  });

  it("follows the person: a member of both workspaces still sees one at a time", async () => {
    await owner`insert into memberships (tenant_id, user_id, role) values (${b.tenantId}, ${a.owner.userId}, 'sales')`;
    const team = await listTeam(a.owner);
    expect(team.map((t) => t.email)).toEqual([a.owner.email]);
    const names = await withTenant(forged(), (tx) => tx.execute<{ name: string }>(sql`select name from widgets`));
    expect(names.map((w) => w.name)).toEqual(["bravo widget"]);
    // Their owner role at Alpha doesn't carry over: at Bravo they are in sales.
    expect(await listOpenInvitations(forged())).toEqual([]);
    expect(await dbError(withTenant(forged(), (tx) => tx.insert(invitations).values({ tenantId: b.tenantId, email: "x@y.test", role: "sales", tokenHash: "h1", invitedBy: a.owner.userId, expiresAt: new Date() })))).toMatch(/row-level security/);
    await owner`delete from memberships where tenant_id = ${b.tenantId} and user_id = ${a.owner.userId}`;
  });

  it("ends the moment someone is deactivated", async () => {
    const tech = await addMember(a.owner, "technician");
    const count = async () => (await withTenant(tech, (tx) => tx.execute(sql`select 1 from widgets`))).length;
    expect(await count()).toBe(1);
    const member = (await listTeam(a.owner)).find((m) => m.userId === tech.userId)!;
    await deactivate(a.owner, member.id);
    expect(await count()).toBe(0);
  });
});

it("the agency role can't read customer data", async () => {
  for (const q of [sql`select * from widgets`, sql`select * from audit_log`, sql`select * from tenant_logos`]) {
    expect(await dbError(platformDb().execute(q))).toMatch(/permission denied/);
  }
});
