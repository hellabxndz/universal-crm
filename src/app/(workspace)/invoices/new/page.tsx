import type { Metadata } from "next";
import { addInvoice } from "../../estimates/actions";
import { DocumentEditor } from "@/components/billing-client";
import { PageTitle } from "@/components/shell";
import { ChooseCustomer } from "@/components/work-client";
import { readerOf, requirePage } from "@/lib/auth/context";
import { editorSetup } from "@/lib/billing/editor";
import { invoiceDefaults } from "@/lib/billing/invoices";
import { isId } from "@/lib/input";

export const metadata: Metadata = { title: "New invoice" };

export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<{ customer?: string; job?: string }> }) {
  const m = await requirePage("invoices.edit");
  const s = await searchParams;
  const jobId = s.job && isId(s.job) ? s.job : undefined;
  const customerId = s.customer && isId(s.customer) ? s.customer : undefined;
  const d = jobId || customerId ? await invoiceDefaults(readerOf(m), { jobId, customerId }) : null;
  if (!d) return <><PageTitle title="New invoice">Who is it for?</PageTitle><ChooseCustomer path="/invoices/new" /></>;
  const { taxes, catalog, tax } = await editorSetup(m);
  return (
    <>
      <span data-roomy hidden />
      <PageTitle title="New invoice">{`For ${d.to.name}. Saved as a draft until you issue it.`}</PageTitle>
      <DocumentEditor save={addInvoice.bind(null, d.customerId, jobId ?? null)} label="Save draft" taxes={taxes} catalog={catalog} currency={m.settings.currency} cancelHref={jobId ? `/jobs/${jobId}` : `/customers/${d.customerId}`}
        initial={{ title: d.title, recipient: d.to.text, notes: "", terms: d.terms, lines: [], discount: { kind: "none", value: "" }, tax, schedule: [{ label: "Full amount", dueOn: d.dueOn, amount: "" }] }} />
    </>
  );
}
