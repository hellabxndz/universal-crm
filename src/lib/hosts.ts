/** Which workspace a hostname belongs to, and the address a workspace is reached at. */
const RESERVED = new Set(["www", "app", "api", "admin", "console", "mail", "email", "smtp", "ftp", "static", "assets", "cdn", "status", "support", "help", "docs", "blog", "billing", "portal", "login", "auth", "dev", "staging", "test", "demo"]);

export const rootDomain = () => (process.env.ROOT_DOMAIN ?? "localhost:3000").toLowerCase();
const subdomainsOn = () => process.env.WORKSPACE_SUBDOMAINS !== "off";
const withoutPort = (host: string) => host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");

export type HostKind = { kind: "root" } | { kind: "slug"; slug: string } | { kind: "custom"; hostname: string };

export function classifyHost(host: string): HostKind {
  const h = withoutPort(host);
  const root = withoutPort(rootDomain());
  if (h === root) return { kind: "root" };
  if (subdomainsOn() && h.endsWith(`.${root}`)) return { kind: "slug", slug: h.slice(0, -root.length - 1) };
  return { kind: "custom", hostname: h };
}

const scheme = (host: string) => (/^(localhost|.+\.localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http" : "https");

export const rootUrl = () => `${scheme(rootDomain())}://${rootDomain()}`;

/** Links in emails are built from configuration, never from the request's Host header. */
export function workspaceUrl(slug: string, customDomain?: string | null) {
  if (customDomain) return `https://${customDomain}`;
  if (!subdomainsOn()) return rootUrl();
  const host = `${slug}.${rootDomain()}`;
  return `${scheme(host)}://${host}`;
}

export function slugProblem(slug: string): string | null {
  if (!/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/.test(slug)) return "Use 3 to 40 lowercase letters, numbers or hyphens for the address.";
  if (RESERVED.has(slug) || slug.includes("--")) return "That address is reserved. Choose another.";
  return null;
}
