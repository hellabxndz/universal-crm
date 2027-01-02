import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { answerDoc } from "../../../actions";
import { Signature } from "@/components/document";
import { Field, Form, Submit, TextArea } from "@/components/form";
import { day, PageTitle } from "@/components/shell";
import { PrintButton, SignaturePad } from "@/components/work-client";
import { isId } from "@/lib/input";
import { requirePortal } from "@/lib/portal/context";
import { portalDocument } from "@/lib/portal/customer";

export const metadata: Metadata = { title: "Document" };

export default async function PortalDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { hash, me } = await requirePortal();
  const { id } = await params;
  const d = isId(id) ? await portalDocument(hash, id) : null;
  if (!d) notFound();
  const image = d.previewType?.startsWith("image/");
  return (
    <>
      <PageTitle title={d.title} action={<PrintButton />}>{`Sent ${day(d.at, d.timezone)}`}</PageTitle>
      {d.status !== "sent" && <p role="status" className={`mb-8 rounded-md px-4 py-3 font-semibold ${d.status === "signed" ? "bg-good-wash text-good" : "bg-wash"}`}>{d.status === "signed" ? "Signed" : "Declined"} by {d.signer} on {day(d.decidedAt!, d.timezone)}.</p>}
      {d.body ? <div className="max-w-prose break-words whitespace-pre-wrap">{d.body}</div> : (
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element -- private, behind the session and a short-lived link */}
          {image && <img src={`/portal/files/${d.fileId}`} alt={d.file ?? ""} className="mb-4 max-h-[70vh] rounded-md border border-line" />}
          <a href={`/portal/files/${d.fileId}`} target="_blank" className={d.status === "sent" && !image ? "btn-plain" : "link"}>{d.status === "sent" && !image ? `Read ${d.file}` : d.file}</a>
        </div>
      )}
      {d.status === "signed" && d.signature && <div className="mt-8"><Signature path={d.signature} /></div>}
      {d.status === "sent" && me.writable && (
        <section className="mt-10 border-t border-line pt-6 print:hidden">
          <h2 className="mb-4 text-lg font-semibold">Sign this document</h2>
          <Form action={answerDoc.bind(null, id, true)} className="max-w-xl space-y-5">
            <Field label="Your full name" name="name" required maxLength={160} autoComplete="name" />
            <SignaturePad name="signature" label="Draw your signature, if you like" />
            <p className="text-sm text-soft">By signing, you agree to this document. Your name, email, the time and your internet address are saved with it.</p>
            <Submit className="btn-primary max-sm:h-12 max-sm:w-full">Sign</Submit>
          </Form>
          <details className="mt-6">
            <summary className="link cursor-pointer">Decline instead</summary>
            <div className="mt-4"><Form action={answerDoc.bind(null, id, false)} className="max-w-xl space-y-5"><Field label="Your full name" name="name" required maxLength={160} autoComplete="name" /><TextArea label="Why? (optional)" name="reason" maxLength={1000} /><Submit className="btn-plain">Decline</Submit></Form></div>
          </details>
        </section>
      )}
    </>
  );
}
