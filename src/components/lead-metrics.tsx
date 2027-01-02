import { CircleDollarSign, Clock, SquareKanban, UsersRound } from "lucide-react";
import { money } from "@/lib/format";
import type { summarizePipeline } from "@/lib/sales/pipeline-summary";

export function LeadMetrics({ summary }: { summary: ReturnType<typeof summarizePipeline> }) {
  return (
    <dl className="lead-metrics" aria-label="Visible pipeline summary">
      <div className="lead-metric">
        <dt>Leads on board <SquareKanban aria-hidden size={18} /></dt>
        <dd>{summary.count}</dd>
        <dd className="lead-metric-note">Open leads shown below</dd>
      </div>
      <div className="lead-metric">
        <dt>Estimated value <CircleDollarSign aria-hidden size={18} /></dt>
        <dd>{summary.values.length ? summary.values.map(([currency, cents]) => (
          <span key={currency} className="block">{money(cents, currency)}</span>
        )) : "Not set"}</dd>
        <dd className="lead-metric-note">{summary.valued} of {summary.count} with an estimate</dd>
      </div>
      <div className="lead-metric">
        <dt>Follow-ups due <Clock aria-hidden size={18} /></dt>
        <dd>{summary.due}</dd>
        <dd className={summary.overdue ? "lead-metric-note text-bad" : "lead-metric-note"}>{summary.overdue} overdue</dd>
      </div>
      <div className="lead-metric">
        <dt>Unassigned <UsersRound aria-hidden size={18} /></dt>
        <dd>{summary.unassigned}</dd>
        <dd className="lead-metric-note">Need an owner</dd>
      </div>
    </dl>
  );
}
