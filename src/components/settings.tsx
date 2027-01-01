import { allowed, type Member } from "@/lib/auth/context";
import { PageTitle, Tabs } from "./shell";

const PAGES = [["/settings", "Business"], ["/settings/sales", "Sales pipeline"], ["/settings/forms", "Website forms"], ["/settings/setup", "Features and versions"]] as const;

export function SettingsHeader({ m, current }: { m: Member; current: (typeof PAGES)[number][0] }) {
  const sales = allowed(m, "leads.view");
  return (
    <>
      <PageTitle title="Settings" />
      <Tabs label="Settings" items={PAGES.filter(([href]) => sales || (href !== "/settings/sales" && href !== "/settings/forms")).map(([href, label]) => ({ href, label, current: href === current }))} />
    </>
  );
}
