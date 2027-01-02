import type { Metadata } from "next";
import Link from "next/link";
import { Board, type Card } from "@/components/board";
import { LeadFilters, LeadsHeader } from "@/components/leads";
import { LeadMetrics } from "@/components/lead-metrics";
import { calendarDay, day, Pager, withQuery } from "@/components/shell";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { money, todayIn } from "@/lib/format";
import { isId } from "@/lib/input";
import { labelOf } from "@/lib/modules/registry";
import { BOARD_LIMIT, LEAD_PAGE, listClosedLeads, listOpenLeads } from "@/lib/sales/leads";
import { listAssignable } from "@/lib/workspace/people";
import { summarizePipeline } from "@/lib/sales/pipeline-summary";

export const metadata: Metadata = { title: "Leads" };
type Query = { view?: string; q?: string; assigned?: string; source?: string; page?: string };

const age = (since: Date, now: Date) => {
  const days = Math.floor((now.getTime() - since.getTime()) / 86_400_000);
  return days < 1 ? "since today" : `${days} ${days === 1 ? "day" : "days"} here`;
};

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const m = await requirePage("leads.view");
  const s = await searchParams;
  const actor = readerOf(m);
  const view = s.view === "won" || s.view === "lost" ? s.view : "open";
  const f = { q: s.q?.slice(0, 200), assignedTo: s.assigned === "none" || (s.assigned && isId(s.assigned)) ? s.assigned : undefined, source: s.source };
  const { stages, sources, lostReasons } = m.config.modules.sales.settings;
  const people = await listAssignable(actor, "leads.view");
  const filters = <LeadFilters view={view} f={f} people={people} sources={sources} />;
  const filtering = !!(f.q || f.assignedTo || f.source);

  if (view === "open") {
    const today = todayIn(m.settings.timezone);
    const now = new Date();
    const rows = await listOpenLeads(actor, f);
    const cards: Card[] = rows.map((l) => ({
      id: l.id, name: l.name, summary: l.summary, stage: l.stage, valueCents: l.valueCents, currency: l.currency, value: l.valueCents === null ? null : money(l.valueCents, l.currency), assignee: l.assignee, age: age(l.stageChangedAt, now),
      due: l.nextDue ? { late: l.nextDue < today, text: l.nextDue < today ? `Follow-up overdue since ${calendarDay(l.nextDue)}` : l.nextDue === today ? "Follow up today" : `Follow up ${calendarDay(l.nextDue)}` } : null,
    }));
    return (
      <>
        <span data-wide hidden />
        <LeadsHeader m={m} view={view} />
        <LeadMetrics summary={summarizePipeline(rows, today)} />
        {filters}
        {!rows.length && <p className="mb-4 text-soft">{filtering ? <>No open leads match. <Link href="/leads" className="link">Show all</Link></> : "No open leads. Add one, or put a form on your website to collect them."}</p>}
        {rows.length === BOARD_LIMIT && <p className="mb-4 text-warn">Showing the newest {BOARD_LIMIT} leads. Search or filter to find older ones.</p>}
        <Board stages={stages} cards={cards} editable={allowed(m, "leads.edit") && m.status === "active"} />
      </>
    );
  }

  const page = Math.min(Math.max(1, Math.trunc(Number(s.page)) || 1), 10_000);
  const { rows, total } = await listClosedLeads(actor, view, f, page);
  return (
    <>
      <span data-roomy hidden />
      <LeadsHeader m={m} view={view} />
      {filters}
      {rows.length ? (
        <div className="lead-table-panel overflow-x-auto">
        <table className="table">
          <thead><tr><th>Lead</th><th>Value</th>{view === "lost" && <th className="max-sm:hidden">Reason</th>}<th className="max-md:hidden">Source</th><th className="max-md:hidden">Assigned to</th><th className="max-sm:hidden">Closed</th></tr></thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id}>
                <td><Link href={`/leads/${l.id}`} className="link">{l.name}</Link>{l.summary && <span className="block text-sm text-soft">{l.summary}</span>}</td>
                <td>{l.valueCents !== null && money(l.valueCents, l.currency)}</td>
                {view === "lost" && <td className="max-sm:hidden">{labelOf(lostReasons, l.lostReason!)}</td>}
                <td className="max-md:hidden">{labelOf(sources, l.source)}</td>
                <td className="max-md:hidden">{l.assignee}</td>
                <td className="whitespace-nowrap text-soft max-sm:hidden">{day(l.closedAt!, m.settings.timezone)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : <p className="border-t border-line py-6 text-soft">{filtering ? "No leads match." : `No ${view} leads yet.`}</p>}
      <Pager page={page} size={LEAD_PAGE} total={total} href={(p) => withQuery("/leads", { ...s, page: p })} />
    </>
  );
}
