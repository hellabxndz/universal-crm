import type { Metadata } from "next";
import { leave } from "../actions";
import { PortalNav } from "@/components/portal";
import { BusinessMark } from "@/components/public-page";
import { brandStyle } from "@/lib/brand";
import { portalBusiness, requirePortal } from "@/lib/portal/context";

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "same-origin" };

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const { me } = await requirePortal();
  const b = await portalBusiness(me.tenantId);
  const items = [
    { href: "/portal", label: "Home" }, ...(me.jobs ? [{ href: "/portal/jobs", label: "Jobs" }] : []), ...(me.billing ? [{ href: "/portal/billing", label: "Billing" }] : []),
    { href: "/portal/documents", label: "Documents" }, { href: "/portal/messages", label: "Messages" },
  ];
  return (
    <div style={brandStyle(b.color)} className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-white focus:p-3">Skip to content</a>
      <header className="border-b border-line bg-wash px-4 sm:px-6 print:hidden">
        <div className="mx-auto max-w-[53rem]">
          <div className="flex items-center justify-between gap-4 pt-4 pb-2"><BusinessMark b={b} /><form action={leave} className="flex min-w-0 items-center gap-4 text-sm"><span className="truncate text-soft max-sm:hidden">{me.name}</span><button className="link cursor-pointer whitespace-nowrap">Sign out</button></form></div>
          <PortalNav items={items} />
        </div>
      </header>
      <main id="main" className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
        {!me.writable && <p role="status" className="mb-8 rounded-md bg-warn-wash px-4 py-3 text-warn">You can read everything here, but sending and booking are paused right now. Contact {b.name} directly.</p>}
        {children}
      </main>
    </div>
  );
}
