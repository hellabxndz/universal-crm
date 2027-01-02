import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Navigation, Phone } from "lucide-react";
import { addSteps, book, callOff, dropStep, eraseJob, removeTime, reopen, saveTimeOf } from "../actions";
import { InvoiceTag } from "@/components/billing";
import { Signature } from "@/components/document";
import { ConfirmForm, Field, Select, TextArea } from "@/components/form";
import { Files } from "@/components/photos";
import { Empty, Panel, Timeline } from "@/components/record";
import { FileUpload } from "@/components/record-client";
import { calendarDay, day, PageTitle } from "@/components/shell";
import { JobTag, TimeFields, VisitList } from "@/components/work";
import { ClockButton, CompleteForm, SignOffForm, StepCheck, VisitDialog } from "@/components/work-client";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { invoicesOf } from "@/lib/billing/invoices";
import { listJobFiles } from "@/lib/customers/files";
import { canDeleteOthers, getTimeline } from "@/lib/customers/timeline";
import { addressLines, clock, duration, mapHref, money, phoneText, plusDays, telHref, timeIn, todayIn } from "@/lib/format";
import { isId } from "@/lib/input";
import { storageConfigured } from "@/lib/storage";
import { getJob, workedMinutes } from "@/lib/work/jobs";
import { appointmentsFor } from "@/lib/work/schedule";
import { listAssignable } from "@/lib/workspace/people";

export const metadata: Metadata = { title: "Job" };
const PHASES = [["before", "Before"], ["after", "After"], [null, "Other files"]] as const;

const Words = ({ title, children }: { title: string; children: string | null }) => children && <Panel title={title}><p className="max-w-prose break-words whitespace-pre-wrap">{children}</p></Panel>;

/** One page for the office and the crew. What a technician may do or see is a shorter version of the same. */
export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const m = await requirePage("jobs.view");
  const { id } = await params;
  const actor = readerOf(m);
  const found = isId(id) ? await getJob(actor, id) : null;
  if (!found) notFound();
  const { job: j, customer, address, contacts, steps, time } = found;
  const tz = m.settings.timezone;
  const today = todayIn(tz);
  const active = m.status === "active";
  const office = allowed(m, "jobs.edit");
  const edit = office && active;
  const work = allowed(m, "jobs.work") && active;
  const supervise = allowed(m, "jobs.supervise") && active;
  const open = j.status === "open" || j.status === "in_progress";
  const subject = { type: "job" as const, id };
  const [visits, files, timeline, people, bills] = await Promise.all([
    appointmentsFor(actor, subject), listJobFiles(actor, id), getTimeline(actor, subject), office ? listAssignable(actor, "jobs.view") : [], allowed(m, "invoices.view") ? invoicesOf(actor, { jobId: id }) : null,
  ]);
  const checklists = m.config.modules.jobs.settings.checklists;
  const clockOn = time.find((t) => !t.endedAt && t.userId === actor.userId);
  const worked = workedMinutes(time);
  const where = address && addressLines(address);
  const phone = customer.phone ?? contacts.find((c) => c.phone)?.phone ?? null;
  const left = steps.filter((s) => !s.doneAt).length;
  return (
    <>
      <span data-roomy hidden />
      <PageTitle
        title={j.title}
        action={
          <>
            {!office && <JobTag status={j.status} />}
            <Link href={`/jobs/${id}/print`} className="btn-plain">{j.status === "completed" ? "Completion report" : "Work order"}</Link>
            {edit && open && <Link href={`/jobs/${id}/edit`} className="btn-plain">Edit</Link>}
            {edit && open && <ConfirmForm danger action={callOff.bind(null, id)} trigger="Cancel job" title={`Cancel job ${j.number}?`} body="Its upcoming visits come off the calendar. You can reopen it later." confirm="Cancel job"><TextArea label="Why" name="reason" required maxLength={1000} rows={2} /></ConfirmForm>}
            {edit && !open && <ConfirmForm action={reopen.bind(null, id)} trigger="Reopen" title={`Reopen job ${j.number}?`} body={j.signedAt ? "The customer's sign-off is removed, because it was for the work as it stands now. The history keeps who signed." : "Work, time and photos so far are kept."} confirm="Reopen" cancel="Cancel" />}
            {supervise && <ConfirmForm danger action={eraseJob.bind(null, id)} trigger="Delete" title={`Delete job ${j.number} for good?`} body="This erases its visits, checklist, time and history. Photos stay on the customer's record. To keep the history, cancel it instead." confirm="Delete for good" />}
          </>
        }
      >
        {`Job ${j.number} for ${customer.name}`}
      </PageTitle>
      {office && <p className="-mt-5 mb-6"><JobTag status={j.status} /></p>}
      {j.status === "cancelled" && j.cancelReason && <p className="mb-6 rounded-md bg-bad-wash px-4 py-3 text-bad">Cancelled: {j.cancelReason}</p>}

      {work && open && (
        <div className="mb-6 flex flex-wrap items-start gap-2 sm:hidden">
          {where && <a className="btn-plain h-12 flex-1" href={mapHref(where.join(", "))} target="_blank" rel="noreferrer"><Navigation size={16} aria-hidden />Directions</a>}
          {phone && <a className="btn-plain h-12 flex-1" href={telHref(phone)}><Phone size={16} aria-hidden />Call</a>}
          <ClockButton jobId={id} running={!!clockOn} large />
          {clockOn && <p className="w-full text-sm text-soft">You started at {clock(clockOn.startedAt, tz)}.</p>}
        </div>
      )}

      <div className="grid gap-x-12 lg:grid-cols-[1fr_20rem]">
        <div className="lg:order-2">
          <Panel title="Visits" action={edit && open && <VisitDialog small trigger="Book" title="Book a visit" action={book.bind(null, subject)} values={{ title: "", notes: "", date: plusDays(today, 1), time: "09:00", minutes: j.estimatedMinutes ?? 120, people: [] }} people={people} titleHint={j.title} save="Book" />}>
            {visits.length ? <VisitList visits={visits} people={people} timeZone={tz} editable={edit} /> : <Empty>None booked.</Empty>}
          </Panel>
          <Panel title="Customer">
            <p className="font-semibold">{office ? <Link className="link" href={`/customers/${customer.id}`}>{customer.name}</Link> : customer.name}</p>
            {customer.phone && <p><a className="link" href={telHref(customer.phone)}>{phoneText(customer.phone)}</a></p>}
            {customer.email && <p><a className="link break-all" href={`mailto:${customer.email}`}>{customer.email}</a></p>}
            {contacts.map((c) => <p key={c.id} className="mt-2">{c.name}{c.title && <span className="text-soft">, {c.title}</span>}{c.phone && <><br /><a className="link" href={telHref(c.phone)}>{phoneText(c.phone)}</a></>}</p>)}
          </Panel>
          <Panel title="Where">
            {where ? (
              <>
                <address className="not-italic">{where.map((l) => <span key={l} className="block">{l}</span>)}</address>
                <a className="link text-sm" href={mapHref(where.join(", "))} target="_blank" rel="noreferrer">Directions</a>
                {address.accessNotes && <p className="mt-2 rounded-md bg-wash px-3 py-2 text-sm whitespace-pre-wrap">{address.accessNotes}</p>}
              </>
            ) : <Empty>No address on this job.</Empty>}
          </Panel>
          <Panel title="Time" action={work && j.status !== "cancelled" && (
            <ConfirmForm small action={saveTimeOf.bind(null, id, null, supervise ? null : actor.userId)} trigger="Add" title="Add time worked" confirm="Add time" cancel="Cancel"><TimeFields date={today} people={supervise ? { list: people, me: actor.userId } : undefined} /></ConfirmForm>
          )}>
            <p>{j.estimatedMinutes ? `${duration(worked)} of ${duration(j.estimatedMinutes)} estimated` : `${duration(worked)} worked`}</p>
            {j.estimatedMinutes !== null && worked > j.estimatedMinutes && <p className="text-sm font-semibold text-warn">{duration(worked - j.estimatedMinutes)} over the estimate</p>}
            <ul className="mt-2 space-y-2 text-sm">
              {time.map((t) => (
                <li key={t.id}>
                  <p>{t.name ?? "Former member"}, {t.endedAt ? duration(workedMinutes([t])) : "working now"}</p>
                  <p className="text-soft">{day(t.startedAt, tz)}, {clock(t.startedAt, tz)}{t.endedAt && ` to ${clock(t.endedAt, tz)}`}</p>
                  {work && t.endedAt && t.userId && (supervise || t.userId === actor.userId) && (
                    <div className="flex gap-4">
                      <ConfirmForm link action={saveTimeOf.bind(null, id, t.id, t.userId)} trigger="Correct" title={`Correct ${t.name}'s time`} confirm="Save" cancel="Cancel"><TimeFields date={todayIn(tz, t.startedAt)} from={timeIn(tz, t.startedAt)} to={timeIn(tz, t.endedAt)} /></ConfirmForm>
                      {supervise && <ConfirmForm link danger action={removeTime.bind(null, t.id)} trigger="Remove" title="Remove this time entry?" confirm="Remove" />}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {work && open && <div className="mt-3 max-sm:hidden"><ClockButton jobId={id} running={!!clockOn} /></div>}
          </Panel>
          {bills && (
            <Panel title="Billing" action={allowed(m, "invoices.edit") && active && j.status !== "cancelled" && !(j.estimateId && bills.length) && <Link href={j.estimateId ? `/estimates/${j.estimateId}` : `/invoices/new?job=${id}`} className="btn-plain btn-sm">Invoice</Link>}>
              {j.estimateId && <p><Link className="link" href={`/estimates/${j.estimateId}`}>Approved estimate</Link></p>}
              {bills.map((b) => <p key={b.id} className="flex items-center justify-between gap-3"><Link className="link" href={`/invoices/${b.id}`}>{b.number ? `Invoice ${b.number}` : "Draft invoice"}, {money(b.totalCents, b.currency)}</Link><InvoiceTag i={b} /></p>)}
              {!bills.length && <Empty>Not invoiced yet.</Empty>}
            </Panel>
          )}
        </div>

        <div className="min-w-0">
          {j.status === "completed" && (
            <Panel title="Completed">
              <p className="text-sm text-soft">{day(j.completedAt!, tz)}{found.finisher && `, by ${found.finisher}`}</p>
              <p className="mt-2 max-w-prose break-words whitespace-pre-wrap">{j.report}</p>
              {j.signedAt ? (
                <div className="mt-4"><p className="text-sm text-soft">Signed off by</p><Signature path={j.signature} /><p className="font-semibold">{j.signerName}</p></div>
              ) : work && <details className="mt-4"><summary className="link cursor-pointer">Get the customer&apos;s sign-off</summary><div className="mt-4"><SignOffForm jobId={id} /></div></details>}
            </Panel>
          )}
          <Words title="Work to do">{j.scope}</Words>
          <Words title="What the customer asked for">{j.customerInstructions}</Words>
          <Words title="Notes for the crew">{j.instructions}</Words>
          {(steps.length > 0 || (edit && open)) && (
            <Panel title={steps.length ? `Checklist, ${steps.length - left} of ${steps.length} done` : "Checklist"} action={edit && open && (
              <ConfirmForm small action={addSteps.bind(null, id)} trigger="Add" title="Add to the checklist" confirm="Add" cancel="Cancel">
                {checklists.length > 0 && <Select label="A saved checklist" name="checklist" defaultValue="" options={[["", "None"], ...checklists.map((c) => [c.key, c.name] as const)]} />}
                <Field label={checklists.length ? "Or one step" : "Step"} name="step" maxLength={200} />
              </ConfirmForm>
            )}>
              {steps.length ? (
                <ul className="divide-y divide-line">
                  {steps.map((s) => (
                    <li key={s.id} className="flex items-center gap-3">
                      <StepCheck id={s.id} label={s.label} done={!!s.doneAt} by={s.doneAt && `${s.doneBy ?? "Former member"}, ${clock(s.doneAt, tz)} on ${calendarDay(todayIn(tz, s.doneAt))}`} disabled={!work || !open} />
                      {edit && open && <ConfirmForm link danger action={dropStep.bind(null, s.id)} trigger="Remove" title="Remove this step?" body={s.label} confirm="Remove" />}
                    </li>
                  ))}
                </ul>
              ) : <Empty>No steps.</Empty>}
            </Panel>
          )}
          <Panel title="Photos and files">
            {!storageConfigured() ? <Empty>File storage isn&apos;t connected yet. Your provider can turn it on.</Empty> : (
              <div className="space-y-5">
                {PHASES.map(([phase, title]) => {
                  const mine = files.filter((f) => f.phase === phase);
                  return (
                    <div key={title}>
                      <h3 className="mb-2 text-sm font-semibold text-soft">{title}</h3>
                      <Files files={mine} canShare={allowed(m, "portal.use") && active} canDelete={(f) => work && (office || files.find((x) => x.id === f.id)?.uploadedBy === actor.userId)} />
                      {work ? <FileUpload to={{ job: id, phase }} label={phase ? `Add ${phase} photos` : "Add files"} accept={phase ? "image/*" : undefined} /> : !mine.length && <Empty>None.</Empty>}
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
          {work && open && <Panel title="Finish the job"><CompleteForm jobId={id} left={left} /></Panel>}
          <Panel title="History"><Timeline subject={subject} items={timeline} today={today} timezone={tz} me={actor.userId} canDeleteAny={canDeleteOthers(m)} editable={work} /></Panel>
        </div>
      </div>
    </>
  );
}
