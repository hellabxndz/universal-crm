import type { Metadata } from "next";
import Form from "next/form";
import { LeadsHeader } from "@/components/leads";
import { calendarDay } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { money, plusDays, todayIn } from "@/lib/format";
import { dateOnly } from "@/lib/input";
import { conversion, salesReport, type ReportRow } from "@/lib/sales/leads";

export const metadata: Metadata = { title: "Lead report" };
const valid = (d?: string) => (dateOnly.safeParse(d).success ? d! : null);

export default async function ReportPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const m = await requirePage("leads.view");
  const s = await searchParams;
  const today = todayIn(m.settings.timezone);
  let [from, to] = [valid(s.from) ?? plusDays(today, -89), valid(s.to) ?? today];
  if (from > to) [from, to] = [to, from];
  const r = await salesReport(readerOf(m), from, to);
  const cash = (c: number) => money(c, m.settings.currency);
  const rate = (x: { won: number; lost: number }) => { const c = conversion(x); return c === null ? "None closed" : `${c}%`; };
  const breakdown = (title: string, first: string, rows: ReportRow[]) => (
    <section className="lead-report-panel mt-6">
      <h2 className="mb-3 font-semibold">{title}</h2>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="table [&_td:not(:first-child)]:text-right [&_td:not(:first-child)]:tabular-nums [&_th:not(:first-child)]:text-right">
            <thead><tr><th>{first}</th><th>New</th><th>Won</th><th>Lost</th><th>Conversion</th><th className="max-sm:hidden">Won value</th></tr></thead>
            <tbody>{rows.map((x) => <tr key={x.key ?? "none"}><td>{x.name}</td><td>{x.created}</td><td>{x.won}</td><td>{x.lost}</td><td className="whitespace-nowrap">{rate(x)}</td><td className="max-sm:hidden">{cash(x.wonCents)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : <p className="text-soft">No leads in this period.</p>}
    </section>
  );
  return (
    <>
      <span data-roomy hidden />
      <LeadsHeader m={m} view="report" />
      <Form action="/leads/report" className="mb-8 flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold">From<input type="date" name="from" defaultValue={from} max={today} className="input mt-1 font-normal" /></label>
        <label className="text-sm font-semibold">To<input type="date" name="to" defaultValue={to} max={today} className="input mt-1 font-normal" /></label>
        <button className="btn-plain">Show</button>
      </Form>
      <dl className="lead-metrics lead-report-metrics" aria-label="Lead report summary">
        {[["New leads", r.total.created], ["Won", r.total.won], ["Lost", r.total.lost], ["Conversion", rate(r.total)], ["Won value", cash(r.total.wonCents)]].map(([k, v]) => (
          <div className="lead-metric" key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      <p className="mt-3 text-sm text-soft">{calendarDay(from)} to {calendarDay(to)}. Conversion is won leads out of all leads closed in the period. Won value uses each lead&apos;s estimated value.</p>
      {breakdown("By source", "Source", r.bySource)}
      {breakdown("By salesperson", "Assigned to", r.byPerson)}
      <section className="lead-report-panel mt-6">
        <h2 className="mb-3 font-semibold">Why leads were lost</h2>
        {r.lostReasons.length ? (
          <div className="overflow-x-auto">
          <table className="table [&_td:not(:first-child)]:text-right [&_th:not(:first-child)]:text-right">
            <thead><tr><th>Reason</th><th>Leads</th><th>Estimated value</th></tr></thead>
            <tbody>{r.lostReasons.map((x) => <tr key={x.name}><td>{x.name}</td><td>{x.n}</td><td>{cash(x.cents)}</td></tr>)}</tbody>
          </table>
          </div>
        ) : <p className="text-soft">None lost in this period.</p>}
      </section>
    </>
  );
}
