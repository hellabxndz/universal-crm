import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deliverInvoice, dropInvoice, giveRefund, makeVoid, remind, takePayment } from "../../estimates/actions";
import { History, InvoiceTag } from "@/components/billing";
import { SendDialog } from "@/components/billing-client";
import { bodyOf, Document, Letterhead, METHOD, PaymentPlan, Terms } from "@/components/document";
import { ConfirmForm, CopyText, Field, Select, TextArea } from "@/components/form";
import { Panel } from "@/components/record";
import { calendarDay, day, PageTitle } from "@/components/shell";
import { PrintButton } from "@/components/work-client";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { getInvoice } from "@/lib/billing/invoices";
import { documentHistory } from "@/lib/customers/timeline";
import { emailConfigured } from "@/lib/email";
import { exact, money, moneyInput } from "@/lib/format";
import { isId } from "@/lib/input";

export const metadata: Metadata = { title: "Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const m = await requirePage("invoices.view");
  const { id } = await params;
  const actor = readerOf(m);
  const found = isId(id) ? await getInvoice(actor, id) : null;
  if (!found) notFound();
  const { invoice: i, installments, payments, today } = found;
  const history = await documentHistory(actor, "invoice", id);
  const tz = m.settings.timezone;
  const active = m.status === "active";
  const edit = allowed(m, "invoices.edit") && active;
  const cash = (c: number) => money(c, i.currency);
  const left = i.totalCents - i.paidCents;
  const draft = i.status === "draft";
  const owed = i.status === "issued" && left > 0;
  const next = installments.find((p) => p.openCents)?.openCents ?? 0;
  return (
    <>
      <span data-roomy hidden />
      <div className="print:hidden">
        <PageTitle
          title={draft ? "Draft invoice" : `Invoice ${i.number}`}
          action={
            <>
              {edit && i.status !== "void" && <SendDialog primary={draft} action={deliverInvoice.bind(null, id)} trigger={draft ? "Issue invoice" : "Send again"} title={draft ? "Issue this invoice" : `Send invoice ${i.number} again`} body={draft ? "It gets its number and can't be edited after this. If something is wrong later, you void it and make another." : "The customer gets the same link again."} confirm={draft ? "Issue" : "Send"} email={found.email} emailOn={emailConfigured()} />}
              {owed && allowed(m, "payments.record") && active && (
                <ConfirmForm primary action={takePayment.bind(null, id)} trigger="Record payment" title="Record a payment" body="For money you received outside this app, like cash or a check." confirm="Record payment" cancel="Cancel">
                  <Field label="Amount" name="amount" required inputMode="decimal" defaultValue={moneyInput(next)} hint={`${cash(left)} left to pay.`} />
                  <Select label="How they paid" name="method" required defaultValue="" options={[["", "Choose"], ["cash", "Cash"], ["check", "Check"], ["card", "Card, on your own terminal"], ["bank", "Bank transfer"], ["other", "Other"]]} />
                  <Field label="Received on" name="receivedOn" type="date" required defaultValue={today} max={today} />
                  <Field label="Reference" name="reference" maxLength={120} placeholder="Check number or receipt" hint="Never enter card numbers." />
                </ConfirmForm>
              )}
              {edit && owed && emailConfigured() && <SendDialog mustEmail action={remind.bind(null, id)} trigger="Send reminder" title="Send a payment reminder" body={i.remindedAt ? `Last reminded ${day(i.remindedAt, tz)}.` : "They get the amount that's due and the invoice's link."} confirm="Send reminder" email={found.email} emailOn />}
              {edit && draft && <Link href={`/invoices/${id}/edit`} className="btn-plain">Edit</Link>}
              <PrintButton label="Print or PDF" />
            </>
          }
        />
      </div>
      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[1fr_18rem]">
        <article className="min-w-0 rounded-lg border border-line p-5 sm:p-8 print:border-0 print:p-0">
          <Letterhead name={m.settings.displayName} logo={m.logo && `/brand/logo?v=${m.logo}`} lines={m.config.modules.billing.settings.letterhead} email={m.settings.supportEmail} phone={m.settings.supportPhone} title={draft ? "Draft invoice" : `Invoice ${i.number}`} />
          <Document d={bodyOf(i, i.billTo, found.lines)} toLabel="Bill to" dates={i.issuedOn ? [["Issued", i.issuedOn]] : []}>
            {i.paidCents > 0 && <><div><dt className="text-soft">Paid</dt><dd>-{exact(i.paidCents, i.currency)}</dd></div><div className="font-semibold"><dt>Left to pay</dt><dd>{exact(left, i.currency)}</dd></div></>}
          </Document>
          {i.status !== "void" && <PaymentPlan today={today} currency={i.currency} rows={installments.map((p) => ({ label: p.label, dueOn: p.dueOn, amount: p.amountCents, open: p.openCents }))} />}
          <Terms>{i.terms}</Terms>
        </article>
        <div className="print:hidden">
          <Panel title="Status">
            <InvoiceTag i={{ ...i, overdue: found.overdue }} />
            {i.status === "void" && <p className="mt-2 whitespace-pre-wrap">{i.voidReason}</p>}
            {i.status === "issued" && <div className="mt-3"><p className="mb-1 text-sm text-soft">Customer&apos;s link</p><CopyText text={found.url} label="Customer's link" /></div>}
          </Panel>
          <Panel title="Payments">
            {payments.length ? (
              <ul className="space-y-3">
                {payments.map((p) => (
                  <li key={p.id}>
                    <p><span className="font-semibold">{cash(p.amountCents)}</span>, {METHOD[p.method]}</p>
                    <p className="text-sm text-soft">{calendarDay(p.receivedOn)}{p.reference && `, ${p.reference}`}, {p.provider ? "confirmed by Stripe" : `recorded by ${p.by ?? "a former member"}`}</p>
                    {p.refundedCents > 0 && <p className="text-sm">{cash(p.refundedCents)} refunded: {p.refundNote}</p>}
                    {allowed(m, "payments.refund") && active && !p.provider && p.refundedCents < p.amountCents && (
                      <ConfirmForm link danger action={giveRefund.bind(null, p.id)} trigger="Refund or correct" title="Refund or correct this payment" body="Records that money went back, or takes off a payment entered by mistake. It doesn't move any money itself." confirm="Save" cancel="Cancel">
                        <Field label="Amount to take off" name="amount" required inputMode="decimal" defaultValue={moneyInput(p.amountCents - p.refundedCents)} /><TextArea label="Why" name="note" required maxLength={1000} rows={2} />
                      </ConfirmForm>
                    )}
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-soft">None yet.</p>}
          </Panel>
          <Panel title="For">
            <p><Link className="link" href={`/customers/${i.customerId}`}>{found.customer}</Link></p>
            {i.jobId && allowed(m, "jobs.view") && <p><Link className="link" href={`/jobs/${i.jobId}`}>Job {found.jobNumber}</Link></p>}
            {i.estimateId && <p><Link className="link" href={`/estimates/${i.estimateId}`}>Estimate {found.estimateNumber}</Link></p>}
          </Panel>
          {edit && (draft || (i.status === "issued" && i.paidCents === 0)) && (
            <Panel title="More">
              {draft ? <ConfirmForm link danger action={dropInvoice.bind(null, id)} trigger="Delete draft" title="Delete this draft?" confirm="Delete draft" />
                : <ConfirmForm link danger action={makeVoid.bind(null, id)} trigger="Void invoice" title={`Void invoice ${i.number}?`} body="The customer no longer owes it, and their link says it was voided. It can't be undone, but you can make a new invoice." confirm="Void invoice"><TextArea label="Why" name="reason" required maxLength={1000} rows={2} /></ConfirmForm>}
            </Panel>
          )}
          {history.length > 0 && <Panel title="History"><History items={history} timezone={tz} /></Panel>}
        </div>
      </div>
    </>
  );
}
