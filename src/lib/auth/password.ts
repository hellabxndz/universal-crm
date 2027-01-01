import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify<string, Buffer, number, ScryptOptions, Buffer>(scryptCb);
// OWASP-recommended scrypt setting that uses about 32 MB per hash.
const COST = { N: 2 ** 15, r: 8, p: 3 };
const maxmem = 128 * 1024 * 1024;

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize("NFKC"), salt, 32, { ...COST, maxmem });
  return ["scrypt", COST.N, COST.r, COST.p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

const DUMMY = `scrypt$${COST.N}$${COST.r}$${COST.p}$AAAAAAAAAAAAAAAAAAAAAA$${"A".repeat(43)}`;

/** Takes the same time whether or not there is a stored hash, so timing doesn't reveal which emails exist. */
export async function verifyPassword(password: string, stored: string | null) {
  const [alg, N, r, p, salt, key] = (stored ?? DUMMY).split("$");
  if (alg !== "scrypt" || !salt || !key) return false;
  const expected = Buffer.from(key, "base64url");
  const actual = await scrypt(password.normalize("NFKC"), Buffer.from(salt, "base64url"), expected.length, { N: Number(N), r: Number(r), p: Number(p), maxmem });
  return timingSafeEqual(actual, expected) && stored !== null;
}

const COMMON = ["password", "qwerty", "letmein", "welcome", "123456", "iloveyou", "admin", "abc123"];

export function passwordProblem(password: string, email: string): string | null {
  if (password.length < 12) return "Use at least 12 characters for your password.";
  if (password.length > 200) return "Use at most 200 characters for your password.";
  const lower = password.toLowerCase();
  const mailbox = email.split("@")[0]!.toLowerCase();
  if (mailbox.length >= 4 && lower.includes(mailbox)) return "Don't use your email address in your password.";
  const rest = COMMON.reduce((s, w) => s.replaceAll(w, ""), lower).replace(/[\d\W_]/g, "");
  if (new Set(lower).size < 5 || rest.length < 4) return "That password is too easy to guess. Try a few unrelated words.";
  return null;
}
