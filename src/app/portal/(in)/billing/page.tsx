import type { Metadata } from "next";
import Link from "next/link";
import { EstimateTag, InvoiceTag } from "@/components/billing";
import { calendarDay, PageTitle, Section } from "@/components/shell";
import { exact } from "@/lib/format";
import { requirePortal } from "@/lib/portal/context";
import { portalBilling } from "@/lib/portal/customer";

export const metadata: Metadata = { title: "Billing" };

export default async function PortalBillingPage() {
  const { hash } = await requirePortal("billing");
  const { estimates, invoices } = await portalBilling(hash);
  return (
    <>
      <PageTitle title="Billing">Your estimates and invoices. Open one to read it, approve it or pay it.</PageTitle>
      <Section title="Invoices">
        {invoices.length ? (
          <ul className="-mt-3 divide-y divide-line">
            {invoices.map((i) => {
              const left = i.status === "issued" ? Math.max(0, i.totalCents - i.paidCents) : 0;
              return <li key={i.key} className="flex items-start justify-between gap-4 py-3"><div className="min-w-0"><Link href={`/i/${i.key}`} className="link break-words">{i.title}</Link><p className="text-sm text-soft">Invoice {i.number}, {exact(i.totalCents, i.currency)}{left > 0 && i.paidCents > 0 && `, ${exact(left, i.currency)} left`}{left > 0 && i.dueOn && `, due ${calendarDay(i.dueOn)}`}</p></div><InvoiceTag i={{ ...i, overdue: left > 0 && !!i.dueOn && i.dueOn < i.today }} /></li>;
            })}
          </ul>
        ) : <p className="text-soft">None yet.</p>}
      </Section>
      <Section title="Estimates">
        {estimates.length ? (
          <ul className="-mt-3 divide-y divide-line">
            {estimates.map((e) => <li key={e.key} className="flex items-start justify-between gap-4 py-3"><div className="min-w-0"><Link href={`/e/${e.key}`} className="link break-words">{e.title}</Link><p className="text-sm text-soft">Estimate {e.number}, {exact(e.cents, e.currency)}{e.status === "sent" && !e.expired && `, valid until ${calendarDay(e.validUntil)}`}</p></div><EstimateTag e={e} /></li>)}
          </ul>
        ) : <p className="text-soft">None yet.</p>}
      </Section>
    </>
  );
}
