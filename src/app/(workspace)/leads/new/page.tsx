import type { Metadata } from "next";
import { LeadForm } from "@/components/leads";
import { PageTitle } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { getCustomer } from "@/lib/customers/service";
import { isId } from "@/lib/input";
import { listAssignable } from "@/lib/workspace/people";
import { addLead } from "../actions";

export const metadata: Metadata = { title: "Add lead" };

export default async function NewLeadPage({ searchParams }: { searchParams: Promise<{ customer?: string }> }) {
  const m = await requirePage("leads.edit");
  const { customer } = await searchParams;
  const actor = readerOf(m);
  const found = customer && isId(customer) ? await getCustomer(actor, customer) : null;
  const { stages, sources } = m.config.modules.sales.settings;
  return (
    <>
      <PageTitle title="Add lead" />
      <LeadForm action={addLead} customer={found?.customer.mergedIntoId ? null : found?.customer} stages={stages} sources={sources} people={await listAssignable(actor, "leads.view")} currency={m.settings.currency} me={actor.userId} save="Add lead" cancelHref={found ? `/customers/${customer}` : "/leads"} />
    </>
  );
}
