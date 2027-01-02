import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { publicBusiness } from "@/components/public-page";
import { getHostTenant } from "@/lib/auth/context";
import { findTenant } from "@/lib/auth/service";
import { hashToken } from "@/lib/crypto";
import { portalMe, portalOpen } from "./customer";

const PROD = process.env.NODE_ENV === "production";
// Separate from the staff session, so being signed in as one never counts as the other.
const COOKIE = PROD ? "__Host-portal" : "portal";

export async function setPortalCookie(token: string) {
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: PROD, path: "/", maxAge: 60 * 86_400 });
}
export const clearPortalCookie = async () => void (await cookies()).set(COOKIE, "", { httpOnly: true, sameSite: "lax", secure: PROD, path: "/", maxAge: 0 });

/** The customer who is signed in at this address, looked up on every request. */
export const getPortal = cache(async () => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const hash = hashToken(token);
  const me = await portalMe(hash);
  const host = await getHostTenant();
  // A session belongs to the business it was opened with, whatever address it is presented at.
  return me && (!host || host.id === me.tenantId) ? { hash, me } : null;
});
export type Portal = NonNullable<Awaited<ReturnType<typeof getPortal>>>;

export async function requirePortal(feature?: "jobs" | "billing"): Promise<Portal> {
  const p = await getPortal();
  if (!p) redirect("/portal/sign-in");
  if (feature && !p.me[feature]) notFound();
  return p;
}
export const portalBusiness = cache((tenantId: string) => publicBusiness(tenantId));

/** The business a sign-in page is for: the one at this address, or the one named where they share an address. */
export const signInBusiness = cache(async (slug?: string) => {
  const t = (await getHostTenant()) ?? (slug ? await findTenant({ slug }) : null);
  return t && (await portalOpen(t.id)) ? t : null;
});
