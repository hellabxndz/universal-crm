import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SettingsHeader } from "@/components/settings";
import { PortalEditor } from "@/components/portal-editor";
import { CopyText } from "@/components/form";
import { Section } from "@/components/shell";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { emailConfigured } from "@/lib/email";
import { bookable, portalAddress } from "@/lib/portal/staff";

export const metadata: Metadata = { title: "Customer portal settings" };

export default async function PortalSettingsPage() {
  const m = await requirePage("config.manage");
  if (!allowed(m, "portal.use")) notFound();
  const [url, people] = await Promise.all([portalAddress(m.tenantId, m.slug), bookable(readerOf(m))]);
  return (
    <>
      <SettingsHeader m={m} current="/settings/portal" />
      <Section title="Where customers sign in" hint="Put this link on your website. Only people you give access to, on a customer's record, can get in.">
        <div className="max-w-xl space-y-3"><CopyText text={url} />{!emailConfigured() && <p className="text-sm text-warn">Email isn&apos;t connected, so this page can&apos;t send sign-in links yet. Until your provider turns it on, make a link on the customer&apos;s record and send it yourself.</p>}</div>
      </Section>
      <PortalEditor version={m.settings.configVersion ?? 0} initial={m.config.modules.portal.settings} disabled={m.status !== "active"} people={people} booking={m.config.modules.jobs.enabled && m.config.modules.staff.enabled} />
    </>
  );
}
