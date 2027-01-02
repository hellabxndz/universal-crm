import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { TeamTabs } from "@/components/people";
import { calendarDay, PageTitle } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { duration, money, plusDays, todayIn } from "@/lib/format";
import { dateOnly } from "@/lib/input";
import { performance, type Performance } from "@/lib/people/performance";

export const metadata: Metadata = { title: "Team performance" };
const valid = (d?: string) => (dateOnly.safeParse(d).success ? d! : null);

export default async function PerformancePage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const m = await requirePage("staff.manage");
  const s = await searchParams;
  const today = todayIn(m.settings.timezone);
  let [from, to] = [valid(s.from) ?? plusDays(today, -29), valid(s.to) ?? today];
  if (from > to) [from, to] = [to, from];
  const rows = await performance(readerOf(m), from, to);
  const on = m.config.modules;
  const cash = (c: number) => money(c, m.settings.currency);
  const columns: [string, (p: Performance) => React.ReactNode][] = [
    ...(on.jobs.enabled ? [["Jobs finished", (p) => p.jobsDone], ["Hours on jobs", (p) => duration(p.minutes)], ["Visits", (p) => p.visits]] as [string, (p: Performance) => React.ReactNode][] : []),
    ...(on.sales.enabled ? [["Leads won", (p) => `${p.won} of ${p.won + p.lost}`], ["Won value", (p) => cash(p.wonCents)]] as [string, (p: Performance) => React.ReactNode][] : []),
    ...(on.billing.enabled ? [["Estimates approved", (p) => p.approved], ["Approved value", (p) => cash(p.approvedCents)]] as [string, (p: Performance) => React.ReactNode][] : []),
    ["Tasks done", (p) => p.tasksDone], ["Overdue now", (p) => (p.tasksLate ? <span className="font-semibold text-bad">{p.tasksLate}</span> : 0)],
  ];
  return (
    <>
      <span data-wide hidden />
      <PageTitle title="Team" />
      <TeamTabs m={m} current="/team/performance" />
      <Form action="/team/performance" className="mb-6 flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold">From<input type="date" name="from" defaultValue={from} max={today} className="input mt-1 font-normal" /></label>
        <label className="text-sm font-semibold">To<input type="date" name="to" defaultValue={to} max={today} className="input mt-1 font-normal" /></label>
        <button className="btn-plain">Show</button>
      </Form>
      <div className="overflow-x-auto">
        <table className="table [&_td:not(:first-child)]:text-right [&_td:not(:first-child)]:whitespace-nowrap [&_td:not(:first-child)]:tabular-nums [&_th:not(:first-child)]:text-right">
          <thead><tr><th>Name</th>{columns.map(([k]) => <th key={k}>{k}</th>)}</tr></thead>
          <tbody>{rows.map((p) => <tr key={p.userId}><td><Link href={`/team/${p.userId}`} className="link">{p.name}</Link>{!p.active && <span className="text-soft"> (no access)</span>}</td>{columns.map(([k, show]) => <td key={k}>{show(p)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <p className="mt-4 max-w-prose text-sm text-soft">{calendarDay(from)} to {calendarDay(to)}. A finished job counts for everyone who was booked on it or clocked time. Leads count for the person they&apos;re assigned to, out of those closed. Estimates count for whoever wrote them. Tasks include follow-ups. Each person sees their own numbers under &quot;Your hours&quot;.</p>
    </>
  );
}
