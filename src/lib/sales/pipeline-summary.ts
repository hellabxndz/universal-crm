type PricedLead = { valueCents: number | null; currency: string };
type PipelineLead = PricedLead & { assignedTo: string | null; nextDue: string | null };

/** Keep currencies separate rather than displaying an invalid combined total. */
export function leadValueByCurrency(leads: readonly PricedLead[]) {
  const totals = new Map<string, number>();
  for (const lead of leads) {
    if (lead.valueCents !== null) {
      totals.set(lead.currency, (totals.get(lead.currency) ?? 0) + lead.valueCents);
    }
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b));
}

/** Summarize only the leads actually returned by the filtered, capped board query. */
export function summarizePipeline(leads: readonly PipelineLead[], today: string) {
  let unassigned = 0;
  let due = 0;
  let overdue = 0;
  for (const lead of leads) {
    if (lead.assignedTo === null) unassigned++;
    if (lead.nextDue !== null && lead.nextDue <= today) {
      due++;
      if (lead.nextDue < today) overdue++;
    }
  }
  return {
    count: leads.length,
    values: leadValueByCurrency(leads),
    valued: leads.filter((lead) => lead.valueCents !== null).length,
    unassigned,
    due,
    overdue,
  };
}
