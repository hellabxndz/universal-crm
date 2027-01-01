import { NextResponse, type NextRequest } from "next/server";

/** Browsers upload and view files straight from storage, through short-lived signed links. */
const storageOrigin = process.env.S3_ENDPOINT && URL.canParse(process.env.S3_ENDPOINT) ? ` ${new URL(process.env.S3_ENDPOINT).origin}` : "";

/** Sets the Content-Security-Policy. Access is checked where data is read, never here. */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${storageOrigin}`,
    `connect-src 'self'${storageOrigin}${dev ? " ws:" : ""}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Public lead forms are made to be embedded in a customer's own website. They carry no session.
    request.nextUrl.pathname.startsWith("/f/") ? "frame-ancestors *" : "frame-ancestors 'none'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = { matcher: [{ source: "/((?!_next/static|_next/image|favicon.ico).*)" }] };
