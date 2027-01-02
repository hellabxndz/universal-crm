import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { InvoicesHeader } from "@/components/billing";
import { METHOD } from "@/components/document";
import { calendarDay } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { moneyReport } from "@/lib/billing/report";
import { money, plusDays, todayIn } from "@/lib/format";
import { dateOnly } from "@/lib/input";

export const metadata: Metadata = { title: "Money report" };
const valid = (d?: string) => (dateOnly.safeParse(d).success ? d! : null);
const monthName = (m: string) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));

const Figures = ({ items }: { items: [string, string, string?][] }) => <dl className="grid grid-cols-2 gap-x-10 gap-y-5 sm:grid-cols-4">{items.map(([k, v, hint]) => <div key={k}><dt className="text-sm text-soft">{k}</dt><dd className="text-2xl font-semibold tracking-tight">{v}</dd>{hint && <dd className="text-sm text-soft">{hint}</dd>}</div>)}</dl>;

const Breakdown = ({ title, head, rows, none }: { title: string; head: string[]; rows: React.ReactNode[][]; none: string }) => (
  <section className="mt-10">
    <h2 className="mb-3 font-semibold">{title}</h2>
    {rows.length ? (
      <div className="overflow-x-auto"><table className="table [&_td:not(:first-child)]:text-right [&_td:not(:first-child)]:tabular-nums [&_th:not(:first-child)]:text-right">
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((row, i) => <tr key={i}>{row.map((c, n) => <td key={n}>{c}</td>)}</tr>)}</tbody>
      </table></div>
    ) : <p className="text-soft">{none}</p>}
  </section>
);

export default async function MoneyReportPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const m = await requirePage("finance.view");
  const s = await searchParams;
  const today = todayIn(m.settings.timezone);
  let [from, to] = [valid(s.from) ?? `${plusDays(`${today.slice(0, 7)}-01`, -60).slice(0, 7)}-01`, valid(s.to) ?? today];
  if (from > to) [from, to] = [to, from];
  const r = await moneyReport(readerOf(m), from, to);
  const cash = (c: number) => money(c, m.settings.currency);
  const owed = Object.values(r.aging).reduce((n, v) => n + v, 0);
  const answered = r.quotes.approved + r.quotes.declined;
  return (
    <>
      <span data-roomy hidden />
      <InvoicesHeader m={m} current="report" />
      <section className="mb-10">
        <h2 className="mb-3 font-semibold">Owed to you now</h2>
        <Figures items={[["Total owed", cash(owed)], ["Overdue", cash(owed - r.aging.current)], ["Estimates waiting", cash(r.quotes.waiting_cents), `${r.quotes.waiting} ${r.quotes.waiting === 1 ? "estimate" : "estimates"}`]]} />
        {owed > 0 && <Breakdown title="By how late it is" head={["Not due yet", "1 to 30 days", "31 to 60 days", "61 to 90 days", "Over 90 days"]} rows={[[cash(r.aging.current), cash(r.aging.d30), cash(r.aging.d60), cash(r.aging.d90), cash(r.aging.older)]]} none="" />}
        {r.debtors.length > 0 && <Breakdown title="Who owes the most" head={["Customer", "Owed"]} none="" rows={r.debtors.map((d) => [<span key="n"><Link className="link" href={`/customers/${d.id}`}>{d.name}</Link>{d.late && <span className="text-sm text-bad"> overdue</span>}</span>, cash(d.owed)])} />}
      </section>
      <div className="border-t border-line pt-8">
        <Form action="/invoices/report" className="mb-8 flex flex-wrap items-end gap-3">
          <label className="text-sm font-semibold">From<input type="date" name="from" defaultValue={from} max={today} className="input mt-1 font-normal" /></label>
          <label className="text-sm font-semibold">To<input type="date" name="to" defaultValue={to} max={today} className="input mt-1 font-normal" /></label>
          <button className="btn-plain">Show</button>
        </Form>
        <Figures items={[["Invoiced", cash(r.invoiced.total), `${r.invoiced.n} ${r.invoiced.n === 1 ? "invoice" : "invoices"}`], ["Collected", cash(r.collected.total), r.collected.refunded > 0 ? `after ${cash(r.collected.refunded)} refunded` : undefined], ["Tax invoiced", cash(r.invoiced.tax)], ["Estimates approved", answered ? `${Math.round((r.quotes.approved / answered) * 100)}%` : "None answered", answered ? `${r.quotes.approved} of ${answered}, ${cash(r.quotes.cents)}` : undefined]]} />
        <p className="mt-3 text-sm text-soft">{calendarDay(from)} to {calendarDay(to)}. Invoiced counts invoices issued in the period that weren&apos;t voided. Collected counts payments received in it, whichever invoice they were for. Collected includes tax.</p>
        <Breakdown title="By month" head={["Month", "Invoiced", "Collected"]} rows={r.months.map((x) => [monthName(x.month), cash(x.invoiced), cash(x.collected)])} none="" />
        <Breakdown title="What was sold, before tax" head={["Service or product", "Invoices", "Total"]} rows={r.services.map((x) => [x.name, x.n, cash(x.total ?? 0)])} none="Nothing invoiced in this period." />
        <Breakdown title="How customers paid" head={["Method", "Payments", "Total"]} rows={r.methods.map((x) => [METHOD[x.method]!.replace(/^./, (c) => c.toUpperCase()), x.n, cash(x.total)])} none="No payments in this period." />
      </div>
    </>
  );
}
