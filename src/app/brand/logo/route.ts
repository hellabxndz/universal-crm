import { getHostTenant, getSession } from "@/lib/auth/context";
import { findLogo } from "@/lib/auth/service";

/** The workspace's logo. Public at the workspace's own address, because its sign-in page shows it. */
export async function GET(request: Request) {
  const host = await getHostTenant();
  const session = host ? null : await getSession();
  const tenantId = host?.id ?? (session && !session.mfaPending ? session.tenantId : null);
  const logo = tenantId ? await findLogo(tenantId) : null;
  if (!logo) return new Response(null, { status: 404 });
  const etag = `"${logo.etag}"`;
  const headers = { ETag: etag, "Cache-Control": "private, max-age=300", "Content-Type": logo.contentType, "Content-Security-Policy": "default-src 'none'" };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(logo.bytes), { headers });
}
