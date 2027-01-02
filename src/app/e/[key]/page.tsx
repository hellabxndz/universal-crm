import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Document, Letterhead, Signature, Terms } from "@/components/document";
import { BackToPortal } from "@/components/back-to-portal";
import { publicBusiness, PublicSheet } from "@/components/public-page";
import { calendarDay } from "@/components/shell";
import { PrintButton } from "@/components/work-client";
import { publicEstimate } from "@/lib/billing/public";
import { exact, money } from "@/lib/format";
import { AnswerForm } from "./answer-form";

export const metadata: Metadata = { title: "Estimate", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** What the customer opens from their link: the estimate, and their answer. */
export default async function PublicEstimatePage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const e = await publicEstimate(key);
  if (!e) notFound();
  const b = await publicBusiness(e.tenantId);
  return (
    <PublicSheet color={b.color}>
      <BackToPortal tenantId={e.tenantId} />
      <Letterhead name={b.name} logo={b.logoSrc} lines={e.letterhead} email={e.email} phone={e.phone} title={`Estimate ${e.number}`} />
      {e.status !== "sent" && <p role="status" className={`mt-6 rounded-md px-4 py-3 font-semibold ${e.status === "approved" ? "bg-good-wash text-good" : "bg-wash"}`}>{e.status === "approved" ? `Approved by ${e.signer} on ${calendarDay(e.decidedOn!)}. Thank you, we'll be in touch about the next step.` : `Declined on ${calendarDay(e.decidedOn!)}.`}</p>}
      <Document d={e} toLabel="Prepared for" dates={[...(e.sentOn ? [["Date", e.sentOn] as [string, string]] : []), ["Valid until", e.validUntil]]}>
        {e.deposit > 0 && <div><dt className="text-soft">Deposit to start</dt><dd>{exact(e.deposit, e.currency)}</dd></div>}
      </Document>
      <Terms>{e.terms}</Terms>
      {e.status === "approved" && e.signature && <div className="mt-6"><p className="text-sm text-soft">Signed by {e.signer}</p><Signature path={e.signature} /></div>}
      {e.status === "sent" && (
        <section className="mt-10 border-t border-line pt-6 print:hidden">
          {e.expired ? <p className="font-semibold">This estimate expired on {calendarDay(e.validUntil)}. Contact us if you&apos;d still like the work done.</p> : <AnswerForm docKey={key} revision={e.revision} total={money(e.total, e.currency)} />}
        </section>
      )}
      <div className="mt-8"><PrintButton /></div>
    </PublicSheet>
  );
}
