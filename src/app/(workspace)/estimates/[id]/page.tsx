import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { billEstimate, decide, deliverEstimate, dropEstimate, duplicate } from "../actions";
import { EstimateTag, History } from "@/components/billing";
import { SendDialog } from "@/components/billing-client";
import { bodyOf, Document, Letterhead, Signature, Terms } from "@/components/document";
import { ConfirmForm, CopyText, Field, TextArea } from "@/components/form";
import { Panel } from "@/components/record";
import { day, PageTitle, when } from "@/components/shell";
import { PrintButton } from "@/components/work-client";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { getEstimate } from "@/lib/billing/estimates";
import { documentHistory } from "@/lib/customers/timeline";
import { emailConfigured } from "@/lib/email";
import { exact, money, todayIn } from "@/lib/format";
import { isId } from "@/lib/input";

export const metadata: Metadata = { title: "Estimate" };

export default async function EstimatePage({ params }: { params: Promise<{ id: string }> }) {
  const m = await requirePage("estimates.view");
  const { id } = await params;
  const actor = readerOf(m);
  const found = isId(id) ? await getEstimate(actor, id) : null;
  if (!found) notFound();
  const { estimate: e, lines } = found;
  const history = await documentHistory(actor, "estimate", id);
  const tz = m.settings.timezone;
  const active = m.status === "active";
  const edit = allowed(m, "estimates.edit") && active;
  const waiting = e.status === "draft" || e.status === "sent";
  const sentBefore = e.status === "sent";
  return (
    <>
      <span data-roomy hidden />
      <div className="print:hidden">
        <PageTitle
          title={`Estimate ${e.number}`}
          action={
            <>
              {edit && waiting && <SendDialog primary={!sentBefore} action={deliverEstimate.bind(null, id)} trigger={sentBefore ? "Send again" : "Send to customer"} title={`Send estimate ${e.number}`} body="They get a link where they can read, approve or decline it. No account is needed." confirm={sentBefore ? "Send again" : "Send"} email={found.email} emailOn={emailConfigured()} />}
              {edit && e.status !== "approved" && <Link href={`/estimates/${id}/edit`} className="btn-plain">Edit</Link>}
              {e.status === "approved" && allowed(m, "jobs.edit") && active && e.customerId && !found.jobs.length && <Link href={`/jobs/new?estimate=${id}`} className="btn-primary">Create job</Link>}
              {e.status === "approved" && allowed(m, "invoices.edit") && active && e.customerId && !found.invoice && <ConfirmForm action={billEstimate.bind(null, id)} trigger="Create invoice" title="Create an invoice?" body={`A draft with the same lines and total${e.depositCents ? `, asking for the ${money(e.depositCents, e.currency)} deposit first` : ""}. You can check it before it goes out.`} confirm="Create invoice" cancel="Cancel" />}
              <PrintButton label="Print or PDF" />
            </>
          }
        />
      </div>
      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[1fr_18rem]">
        <article className="min-w-0 rounded-lg border border-line p-5 sm:p-8 print:border-0 print:p-0">
          <Letterhead name={m.settings.displayName} logo={m.logo && `/brand/logo?v=${m.logo}`} lines={m.config.modules.billing.settings.letterhead} email={m.settings.supportEmail} phone={m.settings.supportPhone} title={`Estimate ${e.number}`} />
          <Document d={bodyOf(e, e.preparedFor, lines)} toLabel="Prepared for" dates={[["Date", todayIn(tz, e.sentAt ?? e.createdAt)], ["Valid until", e.validUntil]]}>
            {e.depositCents > 0 && <div><dt className="text-soft">Deposit to start</dt><dd>{exact(e.depositCents, e.currency)}</dd></div>}
          </Document>
          <Terms>{e.terms}</Terms>
        </article>
        <div className="print:hidden">
          <Panel title="Status">
            <EstimateTag e={{ status: e.status, expired: found.expired }} />
            {e.decidedAt && (
              <div className="mt-3">
                <p>{e.status === "approved" ? "Approved" : "Declined"} by <span className="font-semibold">{e.signerName}</span></p>
                <p className="text-sm text-soft">{when(e.decidedAt, tz)}, {e.decidedVia === "online" ? `on the estimate's page${e.signerIp ? `, from ${e.signerIp}` : ""}` : `entered by ${found.decider ?? "a former member"}`}</p>
                <Signature path={e.signature} />
                {e.declineReason && <p className="mt-2 whitespace-pre-wrap">{e.declineReason}</p>}
              </div>
            )}
            {sentBefore && <div className="mt-3"><p className="mb-1 text-sm text-soft">Customer&apos;s link</p><CopyText text={found.url} label="Customer's link" /></div>}
            {edit && sentBefore && (
              <div className="mt-4 flex flex-wrap gap-2">
                <ConfirmForm small action={decide.bind(null, id, true)} trigger="They approved it" title="Record their approval" body="For an answer given in person or by phone. It is saved as entered by you, and the estimate can't change after it." confirm="Record approval" cancel="Cancel"><Field label="Who approved it" name="name" required maxLength={160} /></ConfirmForm>
                <ConfirmForm small action={decide.bind(null, id, false)} trigger="They declined" title="Record that they declined" confirm="Record" cancel="Cancel"><Field label="Who decided" name="name" required maxLength={160} /><TextArea label="Why" name="note" maxLength={1000} rows={2} /></ConfirmForm>
              </div>
            )}
          </Panel>
          <Panel title="For">
            {e.customerId && <p><Link className="link" href={`/customers/${e.customerId}`}>{found.customer}</Link></p>}
            {e.leadId && allowed(m, "leads.view") && <p>Lead: <Link className="link" href={`/leads/${e.leadId}`}>{found.lead}</Link></p>}
            {e.status === "approved" && !e.customerId && <p className="mt-1 text-sm text-soft">Mark the lead as won to make them a customer. Then you can create the job and the invoice.</p>}
          </Panel>
          {(found.jobs.length > 0 || found.invoice) && (
            <Panel title="Made from this">
              {allowed(m, "jobs.view") && found.jobs.map((j) => <p key={j.id}><Link className="link" href={`/jobs/${j.id}`}>Job {j.number}</Link></p>)}
              {found.invoice && <p><Link className="link" href={`/invoices/${found.invoice.id}`}>{found.invoice.number ? `Invoice ${found.invoice.number}` : "Draft invoice"}</Link></p>}
            </Panel>
          )}
          {edit && (
            <Panel title="More">
              <div className="flex gap-5"><ConfirmForm link action={duplicate.bind(null, id)} trigger="Copy" title="Copy this estimate?" body="A new draft with the same lines, for the same customer." confirm="Copy" cancel="Cancel" />
                {e.status === "draft" && !e.sentAt && <ConfirmForm link danger action={dropEstimate.bind(null, id)} trigger="Delete draft" title={`Delete estimate ${e.number}?`} body="Nobody outside your team has seen it." confirm="Delete draft" />}</div>
            </Panel>
          )}
          <Panel title="History"><History items={history} timezone={tz} /></Panel>
          <p className="text-sm text-soft">Started {day(e.createdAt, tz)}</p>
        </div>
      </div>
    </>
  );
}
