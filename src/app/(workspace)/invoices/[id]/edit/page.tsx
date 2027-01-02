import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { editInvoice } from "../../../estimates/actions";
import { DocumentEditor } from "@/components/billing-client";
import { PageTitle } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { editorSetup, editorValues } from "@/lib/billing/editor";
import { getInvoice } from "@/lib/billing/invoices";
import { moneyInput } from "@/lib/format";
import { isId } from "@/lib/input";

export const metadata: Metadata = { title: "Edit invoice" };

export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const m = await requirePage("invoices.edit");
  const { id } = await params;
  const found = isId(id) ? await getInvoice(readerOf(m), id) : null;
  if (!found) notFound();
  const i = found.invoice;
  if (i.status !== "draft") redirect(`/invoices/${id}`);
  const { taxes, catalog, tax } = await editorSetup(m, i);
  return (
    <>
      <span data-roomy hidden />
      <PageTitle title="Edit draft invoice">{`For ${found.customer}`}</PageTitle>
      <DocumentEditor save={editInvoice.bind(null, id)} label="Save" taxes={taxes} catalog={catalog} currency={i.currency} cancelHref={`/invoices/${id}`} note={i.estimateId ? "This invoice came from an approved estimate. Changes here aren't part of what the customer approved." : undefined}
        initial={{ ...editorValues(i, i.billTo, found.lines, tax), schedule: found.installments.map((p) => ({ label: p.label, dueOn: p.dueOn, amount: moneyInput(p.amountCents) })) }} />
    </>
  );
}
