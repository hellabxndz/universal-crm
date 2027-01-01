import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LeadForm } from "@/components/leads";
import { PageTitle } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { isId } from "@/lib/input";
import { getLead } from "@/lib/sales/leads";
import { listAssignable } from "@/lib/workspace/people";
import { editLead } from "../../actions";

export const metadata: Metadata = { title: "Edit lead" };

export default async function EditLeadPage({ params }: { params: Promise<{ id: string }> }) {
  const m = await requirePage("leads.edit");
  const { id } = await params;
  const actor = readerOf(m);
  const found = isId(id) ? await getLead(actor, id) : null;
  if (!found) notFound();
  const { lead, assignee, customerName, referrerName } = found;
  return (
    <>
      <PageTitle title={`Edit ${lead.name}`} />
      <LeadForm action={editLead.bind(null, id)} values={{ ...lead, assignee, customer: lead.customerId ? { id: lead.customerId, name: customerName ?? "Customer" } : null, referrer: lead.referredById ? { id: lead.referredById, name: referrerName ?? "Customer" } : null }}
        sources={m.config.modules.sales.settings.sources} people={await listAssignable(actor, "leads.view")} currency={m.settings.currency} me={actor.userId} save="Save" cancelHref={`/leads/${id}`} />
    </>
  );
}
