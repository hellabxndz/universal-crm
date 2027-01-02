import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { takeBack } from "../../../../inbox/actions";
import { Signature } from "@/components/document";
import { ConfirmForm } from "@/components/form";
import { AgreementTag } from "@/components/portal-staff";
import { PageTitle, when } from "@/components/shell";
import { PrintButton } from "@/components/work-client";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { isId } from "@/lib/input";
import { getAgreement } from "@/lib/portal/staff";

export const metadata: Metadata = { title: "Document to sign" };

export default async function AgreementPage({ params }: { params: Promise<{ id: string; docId: string }> }) {
  const m = await requirePage("portal.use");
  const { id, docId } = await params;
  const found = isId(docId) ? await getAgreement(readerOf(m), docId) : null;
  if (!found || found.a.customerId !== id) notFound();
  const { a, customer, file, sender } = found;
  const tz = m.settings.timezone;
  const proof: [string, string | null][] = [["Name", a.signerName], ["Signed in as", a.signerEmail], ["When", a.decidedAt && when(a.decidedAt, tz)], ["Internet address", a.signerIp], ["Browser", a.signerAgent], ["File fingerprint (SHA-256)", a.fileSha256]];
  return (
    <>
      <PageTitle title={a.title} action={<><PrintButton />{a.status === "sent" && allowed(m, "agreements.send") && m.status === "active" && <ConfirmForm danger action={takeBack.bind(null, docId)} trigger="Take back" title="Take this document back?" body="They can't open or sign it any more. To change something, send a new one." confirm="Take back" />}</>}>
        For <Link href={`/customers/${id}`} className="link">{customer}</Link>, sent {when(a.createdAt, tz)}{sender && ` by ${sender}`}
      </PageTitle>
      <p className="-mt-5 mb-6"><AgreementTag status={a.status} /></p>
      {a.status === "sent" && <p className="mb-6 rounded-md bg-wash px-4 py-3 print:hidden">It&apos;s waiting under Documents in their portal. This page shows their answer as soon as they give it.</p>}
      {a.body ? <div className="max-w-prose break-words whitespace-pre-wrap">{a.body}</div> : <p><a href={`/files/${a.fileId}`} target="_blank" className="link">{file}</a></p>}
      {(a.status === "signed" || a.status === "declined") && (
        <section className="mt-10 border-t border-line pt-6">
          <h2 className="mb-3 text-lg font-semibold">{a.status === "signed" ? "Signature" : "Declined"}</h2>
          {a.declineReason && <p className="mb-4 max-w-prose whitespace-pre-wrap">{a.declineReason}</p>}
          <Signature path={a.signature} />
          <dl className="mt-3 space-y-1 text-sm">{proof.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="inline text-soft">{k}: </dt><dd className="inline break-all">{v}</dd></div>)}</dl>
        </section>
      )}
    </>
  );
}
