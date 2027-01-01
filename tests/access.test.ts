import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { schema, withTenant } from "@/db";
import { acceptInvitation, findInvitation, listWorkspaces, platformRole } from "@/lib/auth/service";
import { createWorkspace, getTenant, inviteOwner, listTenants, setWorkspaceStatus } from "@/lib/platform/service";
import { listActivity } from "@/lib/workspace/audit";
import { imageType, removeLogo, setLogo, setRequireMfa, updateSettings } from "@/lib/workspace/settings";
import { changeRole, deactivate, invite, listOpenInvitations, listTeam, reactivate } from "@/lib/workspace/team";
import { addMember, client, dbError, makeStaff, makeWorkspace, owner, PASSWORD, signInAt, tokenOf, uniq, type Person } from "./support/fixtures";

const { memberships } = schema;
let w: Awaited<ReturnType<typeof makeWorkspace>>;
let admin: Person, manager: Person, sales: Person;
const settings = { displayName: "Acme", brandColor: "#123456", timezone: "America/Chicago", supportEmail: "", supportPhone: "" };
const idOf = async (p: Person) => (await listTeam(w.owner)).find((m) => m.userId === p.userId)!.id;

beforeAll(async () => {
  w = await makeWorkspace();
  admin = await addMember(w.owner, "admin");
  manager = await addMember(w.owner, "manager");
  sales = await addMember(w.owner, "sales");
});

describe("roles", () => {
  it("limit who manages the team", async () => {
    for (const p of [manager, sales]) {
      await expect(invite(p, { email: "x@biz.test", role: "sales" })).rejects.toThrow("permission");
      await expect(deactivate(p, await idOf(admin))).rejects.toThrow();
      await expect(updateSettings(p, settings)).rejects.toThrow("permission");
    }
    await expect(invite(admin, { email: "x@biz.test", role: "owner" })).rejects.toThrow("permission");
    await expect(changeRole(admin, await idOf(w.owner), "sales")).rejects.toThrow("Only an owner");
    await expect(changeRole(admin, await idOf(sales), "owner")).rejects.toThrow("permission");
    await expect(changeRole(admin, await idOf(admin), "manager")).rejects.toThrow("your own access");
  });

  it("are enforced by the database when the app's own check is skipped", async () => {
    const promoteSelf = (p: Person) => withTenant(p, (tx) => tx.update(memberships).set({ role: "owner" }).where(eq(memberships.userId, p.userId)).returning({ id: memberships.id }));
    expect(await promoteSelf(sales)).toEqual([]);
    expect(await dbError(promoteSelf(admin))).toMatch(/Only an owner/);
    expect(await listActivity(sales)).toEqual([]);
    expect(await listOpenInvitations(manager)).toEqual([]);
    expect(await withTenant(manager, (tx) => tx.update(schema.tenantSettings).set({ displayName: "Mine" }).returning({ id: schema.tenantSettings.tenantId }))).toEqual([]);
  });

  it("can be changed, and every change is recorded with who did it", async () => {
    await changeRole(admin, await idOf(sales), "receptionist");
    await changeRole(w.owner, await idOf(sales), "sales");
    const log = await listActivity(w.owner);
    expect(log[0]).toMatchObject({ action: "team.role_changed", who: "Acme Owner", details: { from: "receptionist", role: "sales" } });
  });

  it("always leave an owner, even when two owners remove each other at once", async () => {
    const x = await makeWorkspace("Duo");
    const second = await addMember(x.owner, "owner");
    const team = await listTeam(x.owner);
    const id = (p: Person) => team.find((m) => m.userId === p.userId)!.id;
    const results = await Promise.allSettled([deactivate(x.owner, id(second)), deactivate(second, id(x.owner))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await owner`select 1 from memberships where tenant_id = ${x.tenantId} and role = 'owner' and status = 'active'`).toHaveLength(1);
  });
});

describe("invitations", () => {
  it("work once", async () => {
    const { url, emailed } = await invite(w.owner, { email: `${uniq("new")}@biz.test`, role: "sales" });
    expect(emailed).toBe(false);
    const go = () => acceptInvitation(tokenOf(url), { name: "New", password: PASSWORD, client });
    const r = await Promise.allSettled([go(), go()]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await findInvitation(tokenOf(url))).toBeNull();
  });

  it("stop working when replaced or expired", async () => {
    const email = `${uniq("again")}@biz.test`;
    const first = await invite(w.owner, { email, role: "sales" });
    const second = await invite(w.owner, { email, role: "technician" });
    expect(await findInvitation(tokenOf(first.url))).toBeNull();
    expect(await findInvitation(tokenOf(second.url))).toMatchObject({ role: "technician" });
    await owner`update invitations set expires_at = now() - interval '1 second' where email = ${email}`;
    await expect(acceptInvitation(tokenOf(second.url), { name: "N", password: PASSWORD, client })).rejects.toThrow("no longer valid");
  });

  it("need the existing password when the person already has an account", async () => {
    const other = await makeWorkspace("Other");
    const { url } = await invite(other.owner, { email: sales.email, role: "manager" });
    await expect(acceptInvitation(tokenOf(url), { name: "", password: "a-wrong-guess-here", client })).rejects.toThrow("already have an account");
    await acceptInvitation(tokenOf(url), { name: "", password: PASSWORD, client });
    expect((await listWorkspaces(sales.userId)).map((x) => x.role).sort()).toEqual(["manager", "sales"]);
  });

  it("bring back someone who was deactivated, with the invited role", async () => {
    const tech = await addMember(w.owner, "technician");
    await deactivate(w.owner, await idOf(tech));
    await expect(signInAt(tech.email, w.tenantId)).rejects.toThrow("don't match");
    await reactivate(w.owner, await idOf(tech));
    await expect(signInAt(tech.email, w.tenantId)).resolves.toBeTruthy();
    await deactivate(w.owner, await idOf(tech));
    const { url } = await invite(w.owner, { email: tech.email, role: "manager" });
    await acceptInvitation(tokenOf(url), { name: "", password: PASSWORD, client });
    expect((await listTeam(w.owner)).find((m) => m.userId === tech.userId)).toMatchObject({ role: "manager", status: "active" });
  });
});

describe("settings", () => {
  it("validate and save branding", async () => {
    await updateSettings(admin, { ...settings, displayName: "Acme Roofing", supportEmail: "hi@acme.test" });
    await expect(updateSettings(admin, { ...settings, brandColor: "red;}" })).rejects.toThrow();
    await expect(updateSettings(admin, { ...settings, timezone: "Mars/Base" })).rejects.toThrow();
    expect(await owner`select display_name, support_email, support_phone from tenant_settings where tenant_id = ${w.tenantId}`).toMatchObject([{ display_name: "Acme Roofing", support_email: "hi@acme.test", support_phone: null }]);
  });

  it("take only real images as a logo", async () => {
    const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(40)]);
    await setLogo(admin, png);
    await expect(setLogo(admin, Buffer.from("<svg onload=alert(1)>"))).rejects.toThrow("PNG, JPEG or WebP");
    await expect(setLogo(admin, Buffer.concat([png, Buffer.alloc(600_000)]))).rejects.toThrow("512 KB");
    await expect(setLogo(sales, png)).rejects.toThrow("permission");
    expect(imageType(Buffer.from("GIF89a"))).toBeNull();
    await removeLogo(admin);
    expect(await owner`select 1 from tenant_logos where tenant_id = ${w.tenantId}`).toHaveLength(0);
  });

  it("let only an owner who uses two-step sign-in require it", async () => {
    await expect(setRequireMfa(admin, true, true)).rejects.toThrow("Only an owner");
    await expect(setRequireMfa(w.owner, true, false)).rejects.toThrow("your own account first");
    await setRequireMfa(w.owner, true, true);
    await setRequireMfa(w.owner, false, true);
  });
});

describe("agency console", () => {
  const input = () => ({ legalName: "Fresh Co", slug: uniq("fresh-"), industry: "hvac" as const, timezone: "America/New_York" });

  it("keeps a new workspace closed until an agency admin approves it", async () => {
    const staff = await makeStaff("staff");
    const boss = await makeStaff("admin");
    const id = await createWorkspace(staff, input());
    await expect(inviteOwner(staff, id, "o@fresh.test")).rejects.toThrow("Activate");
    await expect(setWorkspaceStatus(staff, id, "active")).rejects.toThrow("agency administrator");
    await setWorkspaceStatus(boss, id, "active");
    await expect(setWorkspaceStatus(boss, id, "active")).rejects.toThrow("changed");
    expect(await getTenant(id)).toMatchObject({ tenant: { status: "active", activatedBy: boss.userId, createdBy: staff.userId } });
    expect((await listTenants()).find((t) => t.id === id)).toMatchObject({ people: 0 });
  });

  it("refuses taken, reserved and malformed addresses", async () => {
    const boss = await makeStaff();
    const one = input();
    await createWorkspace(boss, one);
    await expect(createWorkspace(boss, one)).rejects.toThrow("already taken");
    for (const slug of ["console", "a", "-x-", "has space", "xn--evil"]) await expect(createWorkspace(boss, { ...input(), slug })).rejects.toThrow();
  });

  it("suspends to read-only with a reason and notice, and restores everything", async () => {
    const x = await makeWorkspace("Pause");
    await expect(setWorkspaceStatus(x.staff, x.tenantId, "suspended", { reason: "", noticeOn: "2026-12-01" })).rejects.toThrow("why");
    await expect(setWorkspaceStatus(x.staff, x.tenantId, "suspended", { reason: "Unpaid", noticeOn: "" })).rejects.toThrow("notice");
    await expect(setWorkspaceStatus(x.staff, x.tenantId, "suspended", { reason: "Unpaid", noticeOn: "2099-01-01" })).rejects.toThrow("future");
    await setWorkspaceStatus(x.staff, x.tenantId, "suspended", { reason: "Unpaid", noticeOn: "2026-12-01" });

    await expect(signInAt(x.owner.email, x.tenantId)).resolves.toBeTruthy();
    expect(await listTeam(x.owner)).toHaveLength(1);
    await expect(updateSettings(x.owner, settings)).rejects.toThrow();
    await expect(invite(x.owner, { email: "z@biz.test", role: "sales" })).rejects.toThrow();

    await setWorkspaceStatus(x.staff, x.tenantId, "active");
    await updateSettings(x.owner, settings);
    // The customer can see what the agency did in their own activity log.
    const agency = (await listActivity(x.owner)).filter((e) => e.kind === "agency").map((e) => e.action);
    expect(agency).toEqual(["workspace.restored", "workspace.suspended", "workspace.owner_invited", "workspace.activated", "workspace.created"]);
  });

  it("is closed to customers and former staff", async () => {
    expect(await platformRole(w.owner.userId)).toBeNull();
    const s = await makeStaff();
    expect(await platformRole(s.userId)).toBe("admin");
    await owner`update platform_staff set disabled_at = now() where user_id = ${s.userId}`;
    expect(await platformRole(s.userId)).toBeNull();
  });
});
