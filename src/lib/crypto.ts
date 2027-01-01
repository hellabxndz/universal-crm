import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";

/** 256 bits, URL-safe. Only its hash is ever stored. */
export const newToken = () => randomBytes(32).toString("base64url");
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function keys() {
  const list = (process.env.ENCRYPTION_KEYS ?? "").split(",").filter(Boolean).map((part) => {
    const i = part.indexOf(":");
    const key = Buffer.from(part.slice(i + 1), "base64");
    if (i < 1 || key.length !== 32) throw new Error("ENCRYPTION_KEYS must be <version>:<base64 of 32 bytes>, comma-separated.");
    return { version: part.slice(0, i).trim(), key };
  });
  if (!list.length) throw new Error("ENCRYPTION_KEYS is not set. See .env.example.");
  return list;
}

/**
 * AES-256-GCM. `context` (for example "mfa:<user id>") is authenticated with the data, so a ciphertext
 * copied onto another row doesn't decrypt.
 */
export function encrypt(plain: string, context: string) {
  const { version, key } = keys()[0]!;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [version, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function decrypt(blob: string, context: string) {
  const [version, iv, tag, data] = blob.split(".");
  const found = keys().find((k) => k.version === version);
  if (!found || !iv || !tag || data === undefined) throw new Error("Can't decrypt: unknown key version or format.");
  const d = createDecipheriv("aes-256-gcm", found.key, Buffer.from(iv, "base64url"), { authTagLength: 16 }).setAAD(Buffer.from(context));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

/** Keyed hashes for short codes, one per configured key so rotation doesn't invalidate them. */
export const keyedHashes = (value: string, context: string) =>
  keys().map(({ key }) => createHmac("sha256", key).update(`${context}:${value}`).digest("hex"));
