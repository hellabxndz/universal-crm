import { allowed, type Member } from "@/lib/auth/context";
import type { Permission } from "@/lib/permissions";
import { PageTitle, Tabs } from "./shell";

const PAGES = [["/settings", "Business"], ["/settings/sales", "Sales pipeline"], ["/settings/forms", "Website forms"], ["/settings/jobs", "Jobs"], ["/settings/billing", "Estimates and invoices"], ["/settings/portal", "Customer portal"], ["/settings/setup", "Features and versions"]] as const;

export function SettingsHeader({ m, current }: { m: Member; current: (typeof PAGES)[number][0] }) {
  const needs: Partial<Record<(typeof PAGES)[number][0], Permission>> = { "/settings/sales": "leads.view", "/settings/forms": "leads.view", "/settings/jobs": "jobs.view", "/settings/billing": "invoices.view", "/settings/portal": "portal.use" };
  return (
    <>
      <PageTitle title="Settings" />
      <Tabs label="Settings" items={PAGES.filter(([href]) => !needs[href] || allowed(m, needs[href])).map(([href, label]) => ({ href, label, current: href === current }))} />
    </>
  );
}
