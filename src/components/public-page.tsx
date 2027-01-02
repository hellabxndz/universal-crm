import { notFound } from "next/navigation";
import { brandStyle, PLATFORM_COLOR } from "@/lib/brand";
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

type Business = Awaited<ReturnType<typeof publicBusiness>>;
export const BusinessMark = ({ b }: { b: Business }) => (
  <span className="flex min-w-0 items-center gap-3">
    {/* eslint-disable-next-line @next/next/no-img-element -- the workspace's own small logo */}
    {b.logoSrc ? <img src={b.logoSrc} alt="" className="h-9 max-w-28 object-contain" /> : <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-md bg-brand font-bold text-on-brand">{b.name.trim().charAt(0).toUpperCase()}</span>}
    <span className="truncate font-semibold">{b.name}</span>
  </span>
);
/** The small page in front of the customer portal. */
export const PortalDoor = ({ b, title, children }: { b: Business | null; title: string; children: React.ReactNode }) => (
  <div style={brandStyle(b?.color ?? PLATFORM_COLOR)} className="grid min-h-screen place-items-center bg-wash px-4 py-10">
    <main className="w-full max-w-md rounded-lg border border-line bg-white p-6 sm:p-8">
      {b && <BusinessMark b={b} />}
      <h1 className="mt-6 mb-2 text-xl font-semibold">{title}</h1>
      {children}
    </main>
  </div>
);
