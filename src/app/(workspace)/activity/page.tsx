import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { PageTitle, when, withQuery } from "@/components/shell";
import { describeEvent } from "@/lib/describe";
import { readerOf, requirePage } from "@/lib/auth/context";
import { isId } from "@/lib/input";
import { listActivity } from "@/lib/workspace/audit";
import { listTeam } from "@/lib/workspace/team";

export const metadata: Metadata = { title: "Activity" };
const PAGE = 50;

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ before?: string; person?: string }> }) {
  const m = await requirePage("activity.view");
  const s = await searchParams;
  const before = Number(s.before);
  const person = s.person && isId(s.person) ? s.person : undefined;
  const [rows, team] = await Promise.all([listActivity(readerOf(m), Number.isSafeInteger(before) && before > 0 ? before : undefined, PAGE + 1, person), listTeam(readerOf(m))]);
  const shown = rows.slice(0, PAGE);
  return (
    <>
      <PageTitle title="Activity">Sign-ins and every change to records, access and settings. Entries can&apos;t be edited or deleted.</PageTitle>
      <Form action="/activity" className="mb-6 flex items-end gap-2">
        <label className="text-sm font-semibold">Show<select name="person" defaultValue={person ?? ""} className="input mt-1 font-normal"><option value="">Everyone</option>{team.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}</select></label>
        <button className="btn-plain">Filter</button>
      </Form>
      <ul className="border-t border-line">
        {shown.map((e) => (
          <li key={e.id} className="flex flex-wrap justify-between gap-x-6 gap-y-1 border-b border-line py-3">
            <p><span className="font-semibold">{e.kind === "agency" ? "Your provider" : e.kind === "system" ? "Your workspace" : e.kind === "customer" ? `${e.details.by} (customer)` : (e.who ?? "Former user")}</span> {describeEvent(e.action, e.details)}</p>
            <p className="text-sm text-soft">{when(e.at, m.settings.timezone)}{e.ip && `, from ${e.ip}`}</p>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="py-6 text-soft">{before ? "Nothing older." : "Nothing yet."}</p>}
      {rows.length > PAGE && <p className="mt-6"><Link className="link" href={withQuery("/activity", { before: shown.at(-1)!.id, person })}>Show older activity</Link></p>}
    </>
  );
}
