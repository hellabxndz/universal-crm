import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Letterhead, Signature } from "@/components/document";
import { Files } from "@/components/photos";
import { day } from "@/components/shell";
import { visitDay, visitTime } from "@/components/work";
import { PrintButton } from "@/components/work-client";
import { readerOf, requirePage } from "@/lib/auth/context";
import { listJobFiles } from "@/lib/customers/files";
import { addressLines, duration, phoneText } from "@/lib/format";
import { isId } from "@/lib/input";
import { getJob, workedMinutes } from "@/lib/work/jobs";
import { appointmentsFor } from "@/lib/work/schedule";

export const metadata: Metadata = { title: "Print job" };

const Block = ({ title, children }: { title: string; children: React.ReactNode }) => children ? <section className="mt-6 break-inside-avoid"><h2 className="mb-1 font-semibold">{title}</h2><div className="whitespace-pre-wrap">{children}</div></section> : null;

/** A work order for the crew before the work, and a completion report for the customer after it. */
export default async function PrintJobPage({ params }: { params: Promise<{ id: string }> }) {
  const m = await requirePage("jobs.view");
  const { id } = await params;
  const actor = readerOf(m);
  const found = isId(id) ? await getJob(actor, id) : null;
  if (!found) notFound();
  const { job: j, customer, address, steps, time } = found;
  const report = j.status === "completed";
  const [visits, files] = await Promise.all([appointmentsFor(actor, { type: "job", id }), listJobFiles(actor, id)]);
  const tz = m.settings.timezone;
  return (
    <>
      <div className="mb-8 flex items-center justify-between gap-4 print:hidden"><Link href={`/jobs/${id}`} className="link">Back to the job</Link><PrintButton /></div>
      <article>
        <Letterhead name={m.settings.displayName} logo={m.logo && `/brand/logo?v=${m.logo}`} lines={m.config.modules.billing.settings.letterhead} email={m.settings.supportEmail} phone={m.settings.supportPhone} title={`${report ? "Completion report" : "Work order"} ${j.number}`} />
        <h1 className="mt-8 text-2xl font-semibold tracking-tight">{j.title}</h1>
        <div className="mt-4 grid gap-6 sm:grid-cols-2 print:grid-cols-2">
          <div><p className="text-sm text-soft">Customer</p><p className="font-semibold">{customer.name}</p>{customer.phone && <p>{phoneText(customer.phone)}</p>}{address && addressLines(address).map((l) => <p key={l}>{l}</p>)}{!report && address?.accessNotes && <p className="text-soft">{address.accessNotes}</p>}</div>
          <div>
            {report ? <><p className="text-sm text-soft">Completed</p><p className="font-semibold">{day(j.completedAt!, tz)}</p>{time.length > 0 && <p>{duration(workedMinutes(time))} of work</p>}</>
              : <><p className="text-sm text-soft">Visits</p>{visits.length ? [...visits].reverse().map((v) => <p key={v.id}>{visitDay(v.startsAt, tz)}, {visitTime(v, tz)}{v.people.length > 0 && <span className="block text-soft">{v.people.map((p) => p.name).join(", ")}</span>}</p>) : <p>None booked</p>}{j.estimatedMinutes && <p>Estimated time: {duration(j.estimatedMinutes)}</p>}</>}
          </div>
        </div>
        {report && <Block title="What was done">{j.report}</Block>}
        <Block title={report ? "Work agreed" : "Work to do"}>{j.scope}</Block>
        <Block title="Customer's instructions">{j.customerInstructions}</Block>
        {!report && <Block title="Notes for the crew">{j.instructions}</Block>}
        <Block title="Checklist">{steps.length > 0 && <ul>{steps.map((s) => <li key={s.id} className="flex gap-2"><span aria-hidden className="mt-1 grid size-4 shrink-0 place-items-center border border-ink text-xs leading-none">{s.doneAt && "✓"}</span><span>{s.label}{report && !s.doneAt && " (not done)"}</span></li>)}</ul>}</Block>
        {report && (["before", "after"] as const).map((p) => {
          const mine = files.filter((f) => f.phase === p && f.previewType?.startsWith("image/"));
          return mine.length > 0 && <section key={p} className="mt-6"><h2 className="mb-2 font-semibold">{p === "before" ? "Before" : "After"}</h2><Files files={mine} canDelete={() => false} /></section>;
        })}
        {report && j.signedAt ? <Block title="Approved by the customer"><Signature path={j.signature} />{j.signerName}, {day(j.signedAt, tz)}</Block> : (
          <section className="mt-12 grid break-inside-avoid grid-cols-2 gap-10"><p className="border-t border-ink pt-1 text-sm">Customer&apos;s signature</p><p className="border-t border-ink pt-1 text-sm">Date</p></section>
        )}
      </article>
    </>
  );
}
