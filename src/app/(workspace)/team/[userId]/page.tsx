import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { passOnWork, requestTimeOff, saveDetails, saveHours } from "../people-actions";
import { ConfirmForm, Field, Form, Select, Submit } from "@/components/form";
import { Numbers, TimeOffFields, TimeOffRow, WeekFields, WeekView } from "@/components/people";
import { calendarDay, day, PageTitle, Section, Tag } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { phoneText, plusDays, telHref, todayIn } from "@/lib/format";
import { isId } from "@/lib/input";
import { openWork, totalWork } from "@/lib/people/handover";
import { getPerson, timeOffOf } from "@/lib/people/hours";
import { performance } from "@/lib/people/performance";
import { can, ROLE_INFO } from "@/lib/permissions";
import { listAssignable } from "@/lib/workspace/people";

export const metadata: Metadata = { title: "Team member" };

export default async function PersonPage({ params }: { params: Promise<{ userId: string }> }) {
  const m = await requirePage("staff.manage");
  const { userId } = await params;
  const actor = readerOf(m);
  const p = isId(userId) ? await getPerson(actor, userId) : null;
  if (!p) notFound();
  const today = todayIn(m.settings.timezone);
  const [off, work, [numbers], people] = await Promise.all([timeOffOf(actor, userId), openWork(actor, userId), performance(actor, plusDays(today, -29), today, userId), listAssignable(actor, "staff.own")]);
  const forms = work.forms;
  if (!can(m.role, "config.manage")) work.forms = 0;
  const edit = m.status === "active";
  const mine = userId === actor.userId;
  const held = ([[work.leads, "open lead", "open leads"], [work.followUps, "follow-up", "follow-ups"], [work.tasks, "task", "tasks"], [work.visits, "booked visit", "booked visits"], [work.forms, "website form that assigns to them", "website forms that assign to them"]] as const).filter(([n]) => n).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  const booking = m.config.modules.portal.enabled && m.config.modules.jobs.enabled;
  return (
    <>
      <PageTitle title={p.name} action={can(m.role, "activity.view") && <Link href={`/activity?person=${userId}`} className="btn-plain">Activity</Link>}>
        {[p.profile?.title, ROLE_INFO[p.role].label, `joined ${day(p.joinedAt, m.settings.timezone)}`].filter(Boolean).join(", ")}
      </PageTitle>
      <div className="-mt-5 mb-8 flex flex-wrap items-center gap-x-5 gap-y-1">
        {p.status !== "active" && <Tag tone="warn">No access</Tag>}
        <a className="link break-all" href={`mailto:${p.email}`}>{p.email}</a>
        {p.profile?.phone && <a className="link" href={telHref(p.profile.phone)}>{phoneText(p.profile.phone)}</a>}
        {p.profile?.startedOn && <span className="text-soft">Started {calendarDay(p.profile.startedOn)}</span>}
      </div>
      {numbers && <Section title="Last 30 days"><Numbers p={numbers} m={m} /></Section>}
      <Section title="Open work" hint="Hand it all to one person when someone leaves or is away for long. Finished work keeps their name.">
        {held.length ? <p className="mb-4">{held.join(", ")}.</p> : <p className="text-soft">Nothing is waiting on them.</p>}
        {forms > work.forms && <p className="mb-4 text-sm text-warn">New leads from {forms} website {forms === 1 ? "form" : "forms"} still go to them. An owner or administrator can change that under Settings, Website forms.</p>}
        {edit && totalWork(work) > 0 && (
          <ConfirmForm action={passOnWork.bind(null, userId)} trigger="Hand over" title={`Hand over ${p.name}'s open work`} body={`${held.join(", ")}. Check the calendar afterwards: visits move even if the other person is busy then.`} confirm="Hand over" cancel="Cancel">
            <Select label="To" name="to" required defaultValue="" options={[["", "Choose someone"], ...people.filter((x) => x.userId !== userId).map((x) => [x.userId, x.name] as const)]} />
          </ConfirmForm>
        )}
      </Section>
      <Section title="Time off">
        {off.length ? <ul className="-mt-3 mb-4 divide-y divide-line">{off.map((t) => <TimeOffRow key={t.id} t={t} decide={edit && (!mine || m.role === "owner")} cancel={edit} />)}</ul> : <p className="mb-4 text-soft">None.</p>}
        {edit && <ConfirmForm action={requestTimeOff.bind(null, userId)} trigger="Add time off" title={`Time off for ${p.name}`} confirm="Add" cancel="Cancel"><TimeOffFields today={today} /></ConfirmForm>}
      </Section>
      <Section title="Usual week" hint="Used to warn before someone is booked outside their hours, and for the times customers can book.">
        {edit ? <Form action={saveHours.bind(null, userId)} className="max-w-lg space-y-5"><WeekFields week={p.week} /><Submit>Save week</Submit></Form> : p.week.length ? <WeekView week={p.week} /> : <p className="text-soft">Not set.</p>}
      </Section>
      {edit && (
        <Section title="Details">
          <Form action={saveDetails.bind(null, userId)} className="max-w-md space-y-5">
            <Field label="Job title" name="title" maxLength={120} defaultValue={p.profile?.title ?? ""} />
            <Field label="Work phone" name="phone" type="tel" maxLength={40} defaultValue={p.profile?.phone ?? ""} />
            <Field label="Started on" name="startedOn" type="date" defaultValue={p.profile?.startedOn ?? ""} />
            {booking ? <label className="flex items-start gap-2"><input type="checkbox" name="takesBookings" value="1" defaultChecked={p.profile?.takesBookings} className="mt-1 size-4 accent-(--brand-ink)" /><span>Customers can book them online<span className="block text-sm text-soft">In their working hours, when they&apos;re free. Kinds of visit are set under Settings, Customer portal.</span></span></label> : p.profile?.takesBookings && <input type="hidden" name="takesBookings" value="1" />}
            <Submit>Save details</Submit>
          </Form>
        </Section>
      )}
    </>
  );
}
