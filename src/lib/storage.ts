import "server-only";
import { createHash } from "node:crypto";
import { AwsClient } from "aws4fetch";
import { errorFields, log } from "./log";

/**
 * Private object storage over the S3 protocol (AWS S3, Cloudflare R2, MinIO and others). Browsers upload
 * and download directly with links that are signed for one object and expire within minutes.
 */
function connection() {
  const { S3_ENDPOINT: endpoint, S3_BUCKET: bucket, S3_ACCESS_KEY_ID: accessKeyId, S3_SECRET_ACCESS_KEY: secretAccessKey, S3_REGION: region } = process.env;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return { base: `${endpoint.replace(/\/+$/, "")}/${bucket}`, client: new AwsClient({ accessKeyId, secretAccessKey, region: region || "auto", service: "s3", retries: 2 }) };
}
export const storageConfigured = () => !!connection();

function connected() {
  const c = connection();
  if (!c) throw new Error("File storage isn't configured.");
  return c;
}

async function sign(key: string, seconds: number, init: { method: string; headers?: Record<string, string> }, query: Record<string, string> = {}) {
  const { base, client } = connected();
  const url = new URL(`${base}/${key}`);
  url.search = new URLSearchParams({ ...query, "X-Amz-Expires": String(seconds) }).toString();
  return (await client.sign(url.toString(), { ...init, aws: { signQuery: true, allHeaders: true } })).url;
}

/** The size is part of the signature, so the link can't be used to store anything bigger. */
export const signUpload = (key: string, size: number) => sign(key, 600, { method: "PUT", headers: { "content-length": String(size) } });

export const signDownload = (key: string, as: { name: string; type: string | null }) =>
  sign(key, 120, { method: "GET" }, {
    "response-content-type": as.type ?? "application/octet-stream",
    "response-content-disposition": `${as.type ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(as.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
  });

/** The stored object's size and first bytes, or null when nothing arrived. */
export async function peek(key: string): Promise<{ size: number; head: Buffer } | null> {
  const { base, client } = connected();
  const res = await client.fetch(`${base}/${key}`, { headers: { range: "bytes=0-63" }, signal: AbortSignal.timeout(10_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Storage answered ${res.status}`);
  const total = res.headers.get("content-range")?.split("/")[1] ?? res.headers.get("content-length");
  return { size: Number(total), head: Buffer.from(await res.arrayBuffer()).subarray(0, 64) };
}

/** The SHA-256 of a stored object, read as a stream. Names the exact bytes someone was asked to sign. */
export async function fingerprint(key: string) {
  const { base, client } = connected();
  const res = await client.fetch(`${base}/${key}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok || !res.body) throw new Error(`Storage answered ${res.status}`);
  const hash = createHash("sha256");
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) hash.update(chunk);
  return hash.digest("hex");
}

/** Failures are logged, not thrown: the record is already gone and nobody can reach the object. */
export async function removeObject(key: string) {
  try {
    const { base, client } = connected();
    const res = await client.fetch(`${base}/${key}`, { method: "DELETE", signal: AbortSignal.timeout(10_000) });
    if (!res.ok && res.status !== 404) throw new Error(`Storage answered ${res.status}`);
  } catch (e) {
    log("error", "storage.delete_failed", { key, ...errorFields(e) });
  }
}
