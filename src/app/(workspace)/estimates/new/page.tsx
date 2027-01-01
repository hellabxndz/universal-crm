import type { Metadata } from "next";
import { addEstimate } from "../actions";
import { DocumentEditor } from "@/components/billing-client";
import { PageTitle } from "@/components/shell";
import { ChooseCustomer } from "@/components/work-client";
import { readerOf, requirePage } from "@/lib/auth/context";
import { editorSetup } from "@/lib/billing/editor";
import { estimateDefaults } from "@/lib/billing/estimates";
import { isId } from "@/lib/input";

export const metadata: Metadata = { title: "New estimate" };

export default async function NewEstimatePage({ searchParams }: { searchParams: Promise<{ customer?: string; lead?: string }> }) {
  const m = await requirePage("estimates.edit");
  const s = await searchParams;
  const who = s.lead && isId(s.lead) ? { leadId: s.lead } : s.customer && isId(s.customer) ? { customerId: s.customer } : null;
  const d = who && (await estimateDefaults(readerOf(m), who));
  if (!who || !d) return <><PageTitle title="New estimate">Who is it for? For someone who isn&apos;t a customer yet, start it from their lead.</PageTitle><ChooseCustomer path="/estimates/new" /></>;
  const { taxes, catalog, tax } = await editorSetup(m);
  return (
    <>
      <span data-roomy hidden />
      <PageTitle title="New estimate">{`For ${d.to.name}. Saved as a draft until you send it.`}</PageTitle>
      <DocumentEditor save={addEstimate.bind(null, who)} label="Save draft" taxes={taxes} catalog={catalog} currency={m.settings.currency} cancelHref={"leadId" in who ? `/leads/${who.leadId}` : `/customers/${who.customerId}`}
        initial={{ title: d.title, recipient: d.to.text, notes: "", terms: d.terms, lines: [], discount: { kind: "none", value: "" }, deposit: { kind: "none", value: "" }, tax, validUntil: d.validUntil }} />
    </>
  );
}
