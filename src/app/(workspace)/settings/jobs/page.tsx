import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SettingsHeader } from "@/components/settings";
import { ChecklistEditor } from "@/components/setup-editors";
import { allowed, requirePage } from "@/lib/auth/context";

export const metadata: Metadata = { title: "Job settings" };

export default async function JobSettingsPage() {
  const m = await requirePage("config.manage");
  if (!allowed(m, "jobs.view")) notFound();
  return <><SettingsHeader m={m} current="/settings/jobs" /><ChecklistEditor version={m.settings.configVersion ?? 0} initial={m.config.modules.jobs.settings.checklists} disabled={m.status !== "active"} /></>;
}
