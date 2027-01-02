import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MatchList } from "@/components/match-list";
import { ConfirmForm, Select, TextArea } from "@/components/form";
import { StagePicker, WinButton } from "@/components/lead-actions";
import { LeadStatusTag } from "@/components/leads";
import { EstimateList } from "@/components/billing";
import { Empty, FollowUps, Panel, Timeline } from "@/components/record";
import { VisitList } from "@/components/work";
import { VisitDialog } from "@/components/work-client";
import { day, PageTitle } from "@/components/shell";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { estimatesOf } from "@/lib/billing/estimates";
import { canDeleteOthers, getTimeline, listFollowUps } from "@/lib/customers/timeline";
import { money, phoneText, plusDays, telHref, todayIn } from "@/lib/format";
import { isId } from "@/lib/input";
import { labelOf, offered } from "@/lib/modules/registry";
import { getLead } from "@/lib/sales/leads";
import { appointmentsFor } from "@/lib/work/schedule";
import { listAssignable } from "@/lib/workspace/people";
import { book } from "../../jobs/actions";
import { eraseLead, linkTo, lose, reopen } from "../actions";

export const metadata: Metadata = { title: "Lead" };

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => <div><dt className="text-sm text-soft">{label}</dt><dd>{children}</dd></div>;

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const m = await requirePage("leads.view");
  const { id } = await params;
  const actor = readerOf(m);
  const found = isId(id) ? await getLead(actor, id) : null;
  if (!found) notFound();
  const { lead: l, assignee, customerName, referrerName, formName, matches } = found;
  const subject = { type: "lead" as const, id };
  const works = allowed(m, "jobs.view");
  const [estimates, visits, timeline, followUps, people] = await Promise.all([
    allowed(m, "estimates.view") ? estimatesOf(actor, { leadId: id }) : null, works ? appointmentsFor(actor, subject) : [], getTimeline(actor, subject), listFollowUps(actor, subject), listAssignable(actor, "leads.view"),
  ]);
  const { stages, sources, lostReasons } = m.config.modules.sales.settings;
  const edit = allowed(m, "leads.edit") && m.status === "active";
  const open = l.status === "open";
  return (
    <>
      <span data-roomy hidden />
      <PageTitle
        title={l.name}
        action={edit && (
          <>
            {open ? (
              <>
                <WinButton id={id} name={l.name} linked={customerName} />
                <ConfirmForm action={lose.bind(null, id)} trigger="Mark as lost" title={`Lost ${l.name}?`} body="It leaves the pipeline. You can reopen it later." confirm="Mark as lost" cancel="Not yet">
                  <Select label="Why" name="reason" required defaultValue="" options={[["", "Choose a reason"], ...offered(lostReasons).map((r) => [r.key, r.name] as const)]} />
                  <TextArea label="Anything to remember" name="note" maxLength={1000} rows={2} />
                </ConfirmForm>
              </>
            ) : <ConfirmForm action={reopen.bind(null, id)} trigger="Reopen" title={`Reopen ${l.name}?`} body="It goes back into the pipeline at the stage it left." confirm="Reopen" cancel="Cancel" />}
            <Link href={`/leads/${id}/edit`} className="btn-plain">Edit</Link>
            {allowed(m, "leads.delete") && <ConfirmForm danger action={eraseLead.bind(null, id)} trigger="Delete" title={`Delete ${l.name} for good?`} body="This erases the lead with its history and follow-ups, and removes it from reports. If you didn't win it, mark it as lost instead." confirm="Delete for good" />}
          </>
        )}
      >
        {l.summary}
      </PageTitle>
      {open ? <StagePicker id={id} stage={l.stage} stages={stages} disabled={!edit} /> : (
        <p className="flex flex-wrap items-center gap-2"><LeadStatusTag status={l.status} /> {day(l.closedAt!, m.settings.timezone)}{l.status === "lost" && `: ${labelOf(lostReasons, l.lostReason!)}`}</p>
      )}
      {matches.length > 0 && edit && (
        <section aria-label="Possible existing customer" className="mt-6 rounded-md bg-warn-wash px-4 py-3">
          <h2 className="font-semibold text-warn">This may be an existing customer</h2>
          <MatchList matches={matches}>{(c) => <ConfirmForm small action={linkTo.bind(null, id, c.id)} trigger="Link" title={`Link to ${c.name}?`} body="This lead and its history will show on their record." confirm="Link" cancel="Cancel" />}</MatchList>
        </section>
      )}
      <div className="lead-record mt-8 grid gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div>
          <Panel title="Details">
            <dl className="space-y-3">
              {l.phone && <Fact label="Phone"><a className="link" href={telHref(l.phone)}>{phoneText(l.phone)}</a></Fact>}
              {l.email && <Fact label="Email"><a className="link break-all" href={`mailto:${l.email}`}>{l.email}</a></Fact>}
              {l.address && <Fact label="Address">{l.address}</Fact>}
              <Fact label="Estimated value">{l.valueCents === null ? "Not set" : money(l.valueCents, l.currency)}</Fact>
              <Fact label="Assigned to">{assignee ?? "Nobody yet"}</Fact>
              <Fact label="Source">{labelOf(sources, l.source)}{formName && `, through "${formName}"`}</Fact>
              {l.referredById && <Fact label="Referred by"><Link className="link" href={`/customers/${l.referredById}`}>{referrerName}</Link></Fact>}
              {l.customerId && <Fact label="Customer"><Link className="link" href={`/customers/${l.customerId}`}>{customerName}</Link></Fact>}
              <Fact label="Added">{day(l.createdAt, m.settings.timezone)}</Fact>
            </dl>
          </Panel>
          {works && (
            <Panel title="Appointments" action={edit && allowed(m, "jobs.edit") && <VisitDialog small trigger="Book" title={`Book time with ${l.name}`} action={book.bind(null, subject)} values={{ title: "", notes: "", date: plusDays(todayIn(m.settings.timezone), 1), time: "09:00", minutes: 60, people: [l.assignedTo ?? actor.userId] }} people={people} needsTitle save="Book" />}>
              {visits.length ? <VisitList visits={visits} people={people} timeZone={m.settings.timezone} editable={edit && allowed(m, "jobs.edit")} showTitle /> : <Empty>None booked.</Empty>}
            </Panel>
          )}
          {estimates && <Panel title="Estimates" action={edit && allowed(m, "estimates.edit") && <Link href={`/estimates/new?lead=${id}`} className="btn-plain btn-sm">Add</Link>}>{estimates.length ? <EstimateList rows={estimates} /> : <Empty>None.</Empty>}</Panel>}
          <FollowUps subject={subject} items={followUps} people={people} today={todayIn(m.settings.timezone)} me={actor.userId} editable={edit} />
        </div>
        <div>
          <Panel title="What they asked for">{l.details ? <p className="max-w-prose break-words whitespace-pre-wrap">{l.details}</p> : <Empty>No details.</Empty>}</Panel>
          <Timeline subject={subject} items={timeline} today={todayIn(m.settings.timezone)} timezone={m.settings.timezone} me={actor.userId} canDeleteAny={canDeleteOthers(m)} editable={edit} />
        </div>
      </div>
    </>
  );
}
