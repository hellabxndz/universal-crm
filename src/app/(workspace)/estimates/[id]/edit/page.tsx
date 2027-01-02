import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { editEstimate } from "../../actions";
import { DocumentEditor } from "@/components/billing-client";
import { PageTitle } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { editorSetup, editorValues, shareValues } from "@/lib/billing/editor";
import { getEstimate } from "@/lib/billing/estimates";
import { isId } from "@/lib/input";

export const metadata: Metadata = { title: "Edit estimate" };
const NOTE = { sent: "The customer already has this estimate. Saving changes what they see on their link, and they'll be asked to read it again before approving.", declined: "The customer declined this version. Saving makes it a draft again, to send as a new version." } as const;

export default async function EditEstimatePage({ params }: { params: Promise<{ id: string }> }) {
  const m = await requirePage("estimates.edit");
  const { id } = await params;
  const found = isId(id) ? await getEstimate(readerOf(m), id) : null;
  if (!found) notFound();
  const e = found.estimate;
  if (e.status === "approved") redirect(`/estimates/${id}`);
  const { taxes, catalog, tax } = await editorSetup(m, e);
  return (
    <>
      <span data-roomy hidden />
      <PageTitle title={`Edit estimate ${e.number}`} />
      <DocumentEditor save={editEstimate.bind(null, id)} label="Save" taxes={taxes} catalog={catalog} currency={e.currency} cancelHref={`/estimates/${id}`} note={e.status === "draft" ? undefined : NOTE[e.status]}
        initial={{ ...editorValues(e, e.preparedFor, found.lines, tax), validUntil: e.validUntil, deposit: shareValues(e.depositKind, e.depositValue) }} />
    </>
  );
}
