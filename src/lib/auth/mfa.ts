import "server-only";
import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import QRCode from "qrcode";
import { authDb, schema, type Tx } from "@/db";
import { decrypt, encrypt, keyedHashes } from "@/lib/crypto";
import { UserError } from "@/lib/errors";
import { base32Encode, matchTotp } from "./totp";

const { userMfa, sessions } = schema;
const ctx = (userId: string) => `mfa:${userId}`;

const lockRow = async (tx: Tx, userId: string) => (await tx.select().from(userMfa).where(eq(userMfa.userId, userId)).for("update"))[0];

/** Starts or restarts setup. Nothing changes at sign-in until confirmEnrollment succeeds. */
export async function beginEnrollment(userId: string, email: string, issuer: string) {
  const secret = base32Encode(randomBytes(20));
  const secretEnc = encrypt(secret, ctx(userId));
  const [row] = await authDb()
    .insert(userMfa)
    .values({ userId, secretEnc })
    .onConflictDoUpdate({ target: userMfa.userId, set: { secretEnc }, setWhere: sql`${userMfa.enabledAt} is null` })
    .returning({ userId: userMfa.userId });
  if (!row) throw new UserError("Two-step sign-in is already on.");
  const uri = `otpauth://totp/${encodeURIComponent(`${issuer}:${email}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
  return { secret, qr: await QRCode.toDataURL(uri, { margin: 1, width: 200 }) };
}

/** Turns two-step sign-in on and returns recovery codes, which are shown once. */
export async function confirmEnrollment(userId: string, sessionId: string, code: string) {
  return authDb().transaction(async (tx) => {
    const row = await lockRow(tx, userId);
    if (!row || row.enabledAt) throw new UserError("Start the setup again.");
    const step = matchTotp(decrypt(row.secretEnc, ctx(userId)), code.replace(/\s/g, ""));
    if (step === null) throw new UserError("That code isn't right. Use the newest code in your app.");
    const codes = Array.from({ length: 8 }, () => base32Encode(randomBytes(8)).slice(0, 12).toLowerCase());
    await tx
      .update(userMfa)
      .set({ enabledAt: new Date(), lastStep: step, recoveryHashes: codes.map((c) => keyedHashes(c, ctx(userId))[0]!) })
      .where(eq(userMfa.userId, userId));
    // Other devices signed in without the second step, so they have to sign in again.
    await tx.delete(sessions).where(sql`${sessions.userId} = ${userId} and ${sessions.id} <> ${sessionId}`);
    await tx.update(sessions).set({ mfaVerifiedAt: new Date() }).where(eq(sessions.id, sessionId));
    return codes.map((c) => c.match(/.{4}/g)!.join("-"));
  });
}

/** Accepts each authenticator code once, and each recovery code once. */
export async function verifyCode(userId: string, input: string): Promise<"app" | "recovery" | null> {
  const code = input.toLowerCase().replace(/[\s-]/g, "");
  return authDb().transaction(async (tx) => {
    const row = await lockRow(tx, userId);
    if (!row?.enabledAt) return null;
    const step = matchTotp(decrypt(row.secretEnc, ctx(userId)), code);
    if (step !== null) {
      if (step <= row.lastStep) return null;
      await tx.update(userMfa).set({ lastStep: step }).where(eq(userMfa.userId, userId));
      return "app";
    }
    const candidates = keyedHashes(code, ctx(userId));
    const left = row.recoveryHashes.filter((h) => !candidates.includes(h));
    if (left.length === row.recoveryHashes.length) return null;
    await tx.update(userMfa).set({ recoveryHashes: left }).where(eq(userMfa.userId, userId));
    return "recovery";
  });
}

export async function disableMfa(userId: string) {
  await authDb().delete(userMfa).where(eq(userMfa.userId, userId));
}
