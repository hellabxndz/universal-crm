import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { InvoiceTag } from "@/components/billing";
import { Panel } from "@/components/record";
import { PortalFiles } from "@/components/portal-files";
import { day, PageTitle } from "@/components/shell";
import { JobTag, visitDay, visitTime } from "@/components/work";
import { addressLines, exact } from "@/lib/format";
import { isId } from "@/lib/input";
import { requirePortal } from "@/lib/portal/context";
import { portalJob } from "@/lib/portal/customer";

export const metadata: Metadata = { title: "Job" };
const PHASES = [["before", "Before"], ["after", "After"], [null, "Other files"]] as const;

export default async function PortalJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { hash } = await requirePortal("jobs");
  const { id } = await params;
  const found = isId(id) ? await portalJob(hash, id) : null;
  if (!found) notFound();
  const { job: j, visits, files, bills, timezone: tz } = found;
  const words = (title: string, text: string | null) => text && <Panel title={title}><p className="max-w-prose break-words whitespace-pre-wrap">{text}</p></Panel>;
  return (
    <>
      <PageTitle title={j.title} action={<JobTag status={j.status} />}>{`Job ${j.number}`}</PageTitle>
      {j.status === "completed" && <Panel title={`Finished ${day(j.completedAt!, tz)}`}><p className="max-w-prose break-words whitespace-pre-wrap">{j.report}</p>{j.signer && <p className="mt-2 text-sm text-soft">Signed off by {j.signer}</p>}</Panel>}
      <Panel title="Visits">
        {visits.length ? <ul className="space-y-3">{visits.map((v) => <li key={v.id}><p className={v.endsAt < new Date() ? "text-soft" : "font-semibold"}>{visitDay(v.startsAt, tz)}, {visitTime(v, tz)}</p>{v.title !== j.title && <p>{v.title}</p>}{v.crew && <p className="text-sm text-soft">With {v.crew.join(" and ")}</p>}</li>)}</ul> : <p className="text-soft">None booked yet.</p>}
      </Panel>
      {j.line1 && <Panel title="Where"><address className="not-italic">{addressLines({ line1: j.line1, line2: j.line2, city: j.city, region: j.region, postalCode: j.postalCode }).map((l) => <span key={l} className="block">{l}</span>)}</address></Panel>}
      {words("Work to do", j.scope)}
      {words("What you asked for", j.asked)}
      {files.length > 0 && <Panel title="Photos and files"><div className="space-y-5">{PHASES.map(([phase, title]) => { const mine = files.filter((f) => f.phase === phase); return mine.length > 0 && <div key={title}><h3 className="mb-2 text-sm font-semibold text-soft">{title}</h3><PortalFiles files={mine} /></div>; })}</div></Panel>}
      {bills.length > 0 && <Panel title="Invoices"><ul className="space-y-2">{bills.map((b) => <li key={b.key} className="flex items-center justify-between gap-4"><Link className="link" href={`/i/${b.key}`}>Invoice {b.number}, {exact(b.cents, b.currency)}</Link><InvoiceTag i={{ status: b.status, overdue: false, totalCents: b.cents, paidCents: b.paid }} /></li>)}</ul></Panel>}
      <p className="mt-6"><Link href="/portal/messages" className="link">Ask about this job</Link></p>
    </>
  );
}
