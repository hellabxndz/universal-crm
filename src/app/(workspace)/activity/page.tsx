import type { Metadata } from "next";
import Link from "next/link";
import { PageTitle, when } from "@/components/shell";
import { describeEvent } from "@/lib/describe";
import { readerOf, requirePage } from "@/lib/auth/context";
import { listActivity } from "@/lib/workspace/audit";

export const metadata: Metadata = { title: "Activity" };
const PAGE = 50;

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  const m = await requirePage("activity.view");
  const before = Number((await searchParams).before);
  const rows = await listActivity(readerOf(m), Number.isSafeInteger(before) && before > 0 ? before : undefined, PAGE + 1);
  const shown = rows.slice(0, PAGE);
  return (
    <>
      <PageTitle title="Activity">Sign-ins and every change to records, access and settings. Entries can&apos;t be edited or deleted.</PageTitle>
      <ul className="border-t border-line">
        {shown.map((e) => (
          <li key={e.id} className="flex flex-wrap justify-between gap-x-6 gap-y-1 border-b border-line py-3">
            <p><span className="font-semibold">{e.kind === "agency" ? "Your provider" : e.kind === "system" ? "Your workspace" : (e.who ?? "Former user")}</span> {describeEvent(e.action, e.details)}</p>
            <p className="text-sm text-soft">{when(e.at, m.settings.timezone)}{e.ip && `, from ${e.ip}`}</p>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="py-6 text-soft">Nothing older.</p>}
      {rows.length > PAGE && <p className="mt-6"><Link className="link" href={`/activity?before=${shown.at(-1)!.id}`}>Show older activity</Link></p>}
    </>
  );
}
