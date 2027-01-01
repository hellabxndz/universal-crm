import { notFound } from "next/navigation";
import { brandStyle } from "@/lib/brand";
import { getHostTenant } from "@/lib/auth/context";
import { findLogo, findTenant } from "@/lib/auth/service";

/** The business a customer's link belongs to. 404 when the link is opened at another business's address. */
export async function publicBusiness(tenantId: string) {
  const host = await getHostTenant();
  if (host && host.id !== tenantId) notFound();
  const [tenant, logo] = [host ?? (await findTenant({ id: tenantId })), await findLogo(tenantId)];
  if (!tenant || tenant.status === "closed") notFound();
  return { ...tenant, logoSrc: logo && `data:${logo.contentType};base64,${Buffer.from(logo.bytes).toString("base64")}` };
}

export const PublicSheet = ({ color, children }: { color: string; children: React.ReactNode }) => (
  <div style={brandStyle(color)} className="min-h-screen bg-wash px-3 py-6 sm:py-10 print:bg-white print:p-0"><main className="mx-auto max-w-3xl rounded-lg border border-line bg-white p-5 sm:p-10 print:border-0 print:p-0">{children}</main></div>
);
