import { describe, expect, it } from "vitest";
import { brandColors } from "@/lib/brand";
import { decrypt, encrypt } from "@/lib/crypto";
import { classifyHost, slugProblem, workspaceUrl } from "@/lib/hosts";
import { underLimit } from "@/lib/rate-limit";
import { beginEnrollment, confirmEnrollment, verifyCode } from "@/lib/auth/mfa";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/auth/password";
import { chooseWorkspace, changePassword, completeMfa, createResetLink, endSession, resetLinkWorks, resetPassword, resolveSession, signIn } from "@/lib/auth/service";
import { base32Encode, currentStep, totpAt } from "@/lib/auth/totp";
import { client, makeWorkspace, owner, PASSWORD, signInAt, tokenOf, uniq } from "./support/fixtures";

describe("sign-in", () => {
  it("gives one answer for a wrong password, an unknown email and someone else's workspace", async () => {
    const [a, b] = [await makeWorkspace("A"), await makeWorkspace("B")];
    const msg = "That email and password don't match.";
    await expect(signInAt(a.owner.email, a.tenantId, "not-the-password")).rejects.toThrow(msg);
    await expect(signInAt("nobody@nowhere.test", a.tenantId)).rejects.toThrow(msg);
    await expect(signInAt(a.owner.email, b.tenantId)).rejects.toThrow(msg);
    const s = await resolveSession((await signInAt(` ${a.owner.email.toUpperCase()} `, a.tenantId)).token);
    expect(s).toMatchObject({ userId: a.owner.userId, tenantId: a.tenantId, mfaPending: false });
  });

  it("stores only a hash of the session token, and honors expiry, idleness, sign-out and disabling", async () => {
    const w = await makeWorkspace();
    const open = async () => (await signInAt(w.owner.email, w.tenantId)).token;
    const t = await open();
    expect(await owner`select 1 from sessions where token_hash = ${t}`).toHaveLength(0);
    await endSession((await resolveSession(t))!.id);
    expect(await resolveSession(t)).toBeNull();
    const idle = await open();
    await owner`update sessions set last_seen_at = now() - interval '8 days' where user_id = ${w.owner.userId}`;
    expect(await resolveSession(idle)).toBeNull();
    const old = await open();
    await owner`update sessions set expires_at = now() where user_id = ${w.owner.userId}`;
    expect(await resolveSession(old)).toBeNull();
    const live = await open();
    await owner`update users set disabled_at = now() where id = ${w.owner.userId}`;
    expect(await resolveSession(live)).toBeNull();
    await expect(open()).rejects.toThrow();
  });

  it("can't switch a session to a workspace the person isn't in", async () => {
    const [a, b] = [await makeWorkspace("A"), await makeWorkspace("B")];
    const s = (await resolveSession((await signInAt(a.owner.email, null)).token))!;
    expect(s.tenantId).toBe(a.tenantId);
    await expect(chooseWorkspace(s, b.tenantId)).rejects.toThrow("isn't available");
  });
});

describe("two-step sign-in", () => {
  it("blocks the password alone, refuses reused codes and accepts a recovery code once", async () => {
    const w = await makeWorkspace();
    const first = (await resolveSession((await signInAt(w.owner.email, w.tenantId)).token))!;
    const other = (await signInAt(w.owner.email, w.tenantId)).token;
    const { secret } = await beginEnrollment(first.userId, first.email, "Test");
    await expect(confirmEnrollment(first.userId, first.id, "000000")).rejects.toThrow("isn't right");
    const code = totpAt(secret, currentStep());
    const recovery = await confirmEnrollment(first.userId, first.id, code);
    expect(recovery).toHaveLength(8);
    expect(await resolveSession(other)).toBeNull();
    await expect(beginEnrollment(first.userId, first.email, "Test")).rejects.toThrow("already on");

    const login = await signIn({ email: w.owner.email, password: PASSWORD, tenantId: w.tenantId, client });
    expect(login.mfaPending).toBe(true);
    const pending = (await resolveSession(login.token))!;
    expect(pending.mfaPending).toBe(true);
    await expect(chooseWorkspace(pending, w.tenantId)).rejects.toThrow();
    await expect(completeMfa(pending, code, client)).rejects.toThrow("already used");
    const full = await completeMfa(pending, recovery[0]!, client);
    expect(await resolveSession(login.token)).toBeNull();
    expect(await resolveSession(full.token)).toMatchObject({ mfaPending: false, tenantId: w.tenantId });
    expect(await verifyCode(first.userId, recovery[0]!)).toBeNull();
    expect(await verifyCode(first.userId, totpAt(secret, currentStep() + 1))).toBe("app");

    const [row] = await owner`select secret_enc, recovery_hashes from user_mfa where user_id = ${first.userId}`;
    expect(JSON.stringify(row)).not.toContain(secret);
  });

  it("matches the RFC 6238 test vector", () => {
    expect(totpAt(base32Encode(Buffer.from("12345678901234567890")), Math.floor(1111111109 / 30))).toBe("081804");
  });
});

describe("passwords", () => {
  it("are salted, verified and screened", async () => {
    const h = await hashPassword(PASSWORD);
    expect(h).not.toBe(await hashPassword(PASSWORD));
    expect(await verifyPassword(PASSWORD, h)).toBe(true);
    expect(await verifyPassword("x", h)).toBe(false);
    expect(await verifyPassword("x", null)).toBe(false);
    for (const bad of ["short", "Password1234!", "aaaaaaaaaaaaaa", "maria.lopez-2027"]) expect(passwordProblem(bad, "maria.lopez@x.test")).not.toBeNull();
    expect(passwordProblem(PASSWORD, "maria@x.test")).toBeNull();
  });

  it("reset with a link that works once and signs everyone out", async () => {
    const w = await makeWorkspace();
    const session = (await signInAt(w.owner.email, w.tenantId)).token;
    const stale = await createResetLink(w.owner.email, "https://x.test");
    const link = await createResetLink(w.owner.email, "https://x.test");
    expect(await createResetLink("nobody@nowhere.test", "https://x.test")).toBeNull();
    expect(await resetLinkWorks(tokenOf(stale!.url))).toBe(false);
    await expect(resetPassword(link!.token, "short")).rejects.toThrow("12 characters");
    await resetPassword(link!.token, "copper-meadow-signal");
    await expect(resetPassword(link!.token, "another-good-phrase")).rejects.toThrow("already used");
    expect(await resolveSession(session)).toBeNull();
    await expect(signInAt(w.owner.email, w.tenantId)).rejects.toThrow();
    await expect(signInAt(w.owner.email, w.tenantId, "copper-meadow-signal")).resolves.toBeTruthy();
  });

  it("change only with the current one, and keep this device signed in", async () => {
    const w = await makeWorkspace();
    const [here, there] = [await signInAt(w.owner.email, w.tenantId), await signInAt(w.owner.email, w.tenantId)];
    const s = (await resolveSession(here.token))!;
    await expect(changePassword(s, "wrong-password-x", "copper-meadow-signal")).rejects.toThrow("current password");
    await changePassword(s, PASSWORD, "copper-meadow-signal");
    expect(await resolveSession(here.token)).not.toBeNull();
    expect(await resolveSession(there.token)).toBeNull();
  });
});

describe("building blocks", () => {
  it("rate limits across callers and resets after the window", async () => {
    const key = uniq("k");
    const hits = await Promise.all(Array.from({ length: 8 }, () => underLimit(key, 5, 60)));
    expect(hits.filter(Boolean)).toHaveLength(5);
    await owner`update rate_limits set reset_at = now() - interval '1 second' where key = ${key}`;
    expect(await underLimit(key, 5, 60)).toBe(true);
  });

  it("encrypts so a value can't be altered, or copied to another person", () => {
    const blob = encrypt("secret", "mfa:1");
    expect(decrypt(blob, "mfa:1")).toBe("secret");
    expect(() => decrypt(blob, "mfa:2")).toThrow();
    expect(() => decrypt(blob.slice(0, -2) + "AA", "mfa:1")).toThrow();
  });

  it("maps addresses to workspaces", () => {
    expect(classifyHost("crm.test:443")).toEqual({ kind: "root" });
    expect(classifyHost("ACME.crm.test")).toEqual({ kind: "slug", slug: "acme" });
    expect(classifyHost("acme.crm.test.evil.com")).toEqual({ kind: "custom", hostname: "acme.crm.test.evil.com" });
    expect(classifyHost("evilcrm.test")).toEqual({ kind: "custom", hostname: "evilcrm.test" });
    expect(workspaceUrl("acme")).toBe("https://acme.crm.test");
    expect(slugProblem("acme-roofing")).toBeNull();
  });

  it("keeps any brand color readable", () => {
    for (const c of ["#ffee00", "#ffffff", "#000000", "#1f5f8b", "#ff66aa"]) expect(brandColors(c).ink).toMatch(/^#[0-9a-f]{6}$/);
    expect(brandColors("#ffee00")).toMatchObject({ fill: "#ffee00", onFill: "#101820" });
    expect(brandColors("#1f5f8b")).toMatchObject({ onFill: "#ffffff", ink: "#1f5f8b" });
  });
});
