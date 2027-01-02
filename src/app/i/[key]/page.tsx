import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { pay } from "./actions";
import { Document, Letterhead, METHOD, PaymentPlan, Terms } from "@/components/document";
import { Form, Submit } from "@/components/form";
import { BackToPortal } from "@/components/back-to-portal";
import { publicBusiness, PublicSheet } from "@/components/public-page";
import { calendarDay } from "@/components/shell";
import { PrintButton } from "@/components/work-client";
import { publicInvoice } from "@/lib/billing/public";
import { amountDue, canPayOnline } from "@/lib/billing/stripe";
import { exact } from "@/lib/format";

export const metadata: Metadata = { title: "Invoice", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function PublicInvoicePage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ paid?: string }> }) {
  const { key } = await params;
  const i = await publicInvoice(key);
  if (!i) notFound();
  const b = await publicBusiness(i.tenantId);
  const cash = (c: number) => exact(c, i.currency);
  const left = i.total - i.paid;
  const owed = i.status === "issued" && left > 0;
  const now = amountDue(i);
  const back = !!(await searchParams).paid;
  return (
    <PublicSheet color={b.color}>
      <BackToPortal tenantId={i.tenantId} />
      <Letterhead name={b.name} logo={b.logoSrc} lines={i.letterhead} email={i.email} phone={i.phone} title={`Invoice ${i.number}`} />
      {i.status === "void" && <p role="status" className="mt-6 rounded-md bg-bad-wash px-4 py-3 font-semibold text-bad">This invoice was voided. There is nothing to pay.</p>}
      {i.status === "issued" && !owed && <p role="status" className="mt-6 rounded-md bg-good-wash px-4 py-3 font-semibold text-good">Paid in full. Thank you.</p>}
      {owed && back && <p role="status" className="mt-6 rounded-md bg-wash px-4 py-3">Thank you. If you finished paying, it shows here as soon as the payment is confirmed. Bank payments can take a few days.</p>}
      {owed && canPayOnline(i) && (
        <div className="mt-6 flex flex-wrap items-start gap-3 rounded-md bg-wash p-4 print:hidden">
          <Form action={pay.bind(null, key, false)} className="space-y-2"><Submit>Pay {cash(now)}{now < left && " now"}</Submit></Form>
          {now < left && <Form action={pay.bind(null, key, true)} className="space-y-2"><Submit className="btn-plain">Pay the full {cash(left)}</Submit></Form>}
          <p className="w-full text-sm text-soft">You pay on Stripe&apos;s secure page. We never see your card number.</p>
        </div>
      )}
      <Document d={i} toLabel="Bill to" dates={[["Issued", i.issuedOn]]}>
        {i.paid > 0 && <><div><dt className="text-soft">Paid</dt><dd>-{cash(i.paid)}</dd></div><div className="font-semibold"><dt>Left to pay</dt><dd>{cash(Math.max(0, left))}</dd></div></>}
      </Document>
      {i.status === "issued" && <PaymentPlan today={i.today} currency={i.currency} rows={i.installments} />}
      {i.payments.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-1 text-sm font-semibold">Payments received</h2>
          <ul className="text-sm">{i.payments.map((p, n) => <li key={n}>{calendarDay(p.on)}: {cash(p.amount)}, {METHOD[p.method]}{p.refunded > 0 && `, ${cash(p.refunded)} refunded`}</li>)}</ul>
        </section>
      )}
      {owed && i.howToPay && <section className="mt-8"><h2 className="mb-1 text-sm font-semibold">How to pay</h2><p className="whitespace-pre-wrap">{i.howToPay}</p></section>}
      <Terms>{i.terms}</Terms>
      <div className="mt-8"><PrintButton /></div>
    </PublicSheet>
  );
}
