import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PipelineEditor } from "@/components/pipeline-editor";
import { SettingsHeader } from "@/components/settings";
import { allowed, requirePage } from "@/lib/auth/context";
import { offered } from "@/lib/modules/registry";

export const metadata: Metadata = { title: "Sales pipeline" };

export default async function SalesSettingsPage() {
  const m = await requirePage("config.manage");
  if (!allowed(m, "leads.view")) notFound();
  const { stages, sources, lostReasons } = m.config.modules.sales.settings;
  const version = m.settings.configVersion ?? 0;
  return (
    <>
      <SettingsHeader m={m} current="/settings/sales" />
      <PipelineEditor version={version} initial={{ stages, sources: offered(sources), lostReasons: offered(lostReasons) }} disabled={m.status !== "active"} />
    </>
  );
}
