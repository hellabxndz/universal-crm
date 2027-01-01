import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { EstimatesHeader, EstimateTag, Filters } from "@/components/billing";
import { calendarDay, day, Pager, withQuery } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { ESTIMATE_PAGE, ESTIMATE_VIEWS, listEstimates, type EstimateView } from "@/lib/billing/estimates";
import { money } from "@/lib/format";

export const metadata: Metadata = { title: "Estimates" };
const LABEL: Record<EstimateView, string> = { all: "All", draft: "Drafts", sent: "Waiting for answer", approved: "Approved", declined: "Declined" };

export default async function EstimatesPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string; page?: string }> }) {
  const m = await requirePage("estimates.view");
  const s = await searchParams;
  const view = ESTIMATE_VIEWS.find((v) => v === s.view) ?? "all";
  const q = s.q?.slice(0, 200) ?? "";
  const page = Math.min(Math.max(1, Math.trunc(Number(s.page)) || 1), 10_000);
  const { rows, total } = await listEstimates(readerOf(m), view, q, page);
  return (
    <>
      <span data-roomy hidden />
      <EstimatesHeader m={m} current="list" />
      <Filters label="Status" items={ESTIMATE_VIEWS.map((v) => ({ href: withQuery("/estimates", { view: v === "all" ? undefined : v, q }), label: LABEL[v], current: v === view }))} />
      <Form action="/estimates" className="mb-5 flex max-w-md gap-2">{view !== "all" && <input type="hidden" name="view" value={view} />}<input type="search" name="q" defaultValue={q} aria-label="Search estimates" placeholder="Title, number or customer" className="input" /><button className="btn-plain">Search</button></Form>
      {rows.length ? (
        <table className="table">
          <thead><tr><th>Estimate</th><th className="max-sm:hidden">For</th><th>Status</th><th className="text-right">Total</th><th className="max-md:hidden">Date</th></tr></thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id}>
                <td><Link href={`/estimates/${e.id}`} className="link break-words">{e.title}</Link><span className="block text-sm text-soft">{e.number}<span className="sm:hidden">, {e.who}</span></span></td>
                <td className="max-sm:hidden">{e.who}</td>
                <td><EstimateTag e={e} /></td>
                <td className="text-right tabular-nums">{money(e.totalCents, e.currency)}</td>
                <td className="text-sm text-soft max-md:hidden">{e.decidedAt ? `Answered ${day(e.decidedAt, m.settings.timezone)}` : e.sentAt ? `Sent ${day(e.sentAt, m.settings.timezone)}, valid until ${calendarDay(e.validUntil)}` : `Started ${day(e.createdAt, m.settings.timezone)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="border-t border-line py-6 text-soft">{q || view !== "all" ? "No estimates here." : "No estimates yet. Start one from a customer, a lead or the button above."}</p>}
      <Pager page={page} size={ESTIMATE_PAGE} total={total} href={(p) => withQuery("/estimates", { ...s, page: p })} />
    </>
  );
}
