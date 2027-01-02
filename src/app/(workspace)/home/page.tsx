import type { Metadata } from "next";
import Link from "next/link";
import { CircleCheck, Circle } from "lucide-react";
import { TaskRow } from "@/components/people";
import { FollowUpRow } from "@/components/record";
import { visitHref, visitTime } from "@/components/work";
import { day, PageTitle } from "@/components/shell";
import { allowed, readerOf, requireMember } from "@/lib/auth/context";
import { approvedWaiting } from "@/lib/billing/estimates";
import { overdueCount } from "@/lib/billing/invoices";
import { myFollowUps } from "@/lib/customers/timeline";
import { todayIn } from "@/lib/format";
import { teamTimeOff } from "@/lib/people/hours";
import { tasksDue } from "@/lib/people/tasks";
import { inboxCounts } from "@/lib/portal/staff";
import { can, ROLE_INFO } from "@/lib/permissions";
import { listJobs, runningClock } from "@/lib/work/jobs";
import { listSchedule } from "@/lib/work/schedule";
import { listOpenInvitations, listTeam } from "@/lib/workspace/team";

export const metadata: Metadata = { title: "Home" };

export default async function HomePage() {
  const m = await requireMember();
  const first = m.session.name.split(" ")[0];
  const manages = can(m.role, "settings.manage");
  const [team, invited] = manages ? await Promise.all([listTeam(readerOf(m)), listOpenInvitations(readerOf(m))]) : [[], []];
  const today = todayIn(m.settings.timezone);
  const due = allowed(m, "customers.view") ? await myFollowUps(readerOf(m), today) : null;
  const actor = readerOf(m);
  const works = allowed(m, "jobs.view");
  const [visits, running, unscheduled, approved, overdue, tasks, inbox, off] = await Promise.all([
    works ? listSchedule(actor, today, today, actor.userId) : null, works ? runningClock(actor) : null, allowed(m, "jobs.edit") ? listJobs(actor, "unscheduled") : null,
    allowed(m, "estimates.edit") ? approvedWaiting(actor) : 0, allowed(m, "invoices.edit") ? overdueCount(actor) : 0,
    allowed(m, "staff.own") ? tasksDue(actor, today) : [], allowed(m, "portal.use") ? inboxCounts(actor) : { requests: 0, messages: 0 }, allowed(m, "staff.manage") ? teamTimeOff(actor) : null,
  ]);
  const jobsWaiting = unscheduled?.total ?? 0;
  const decide = (off?.waiting ?? []).filter((t) => m.role === "owner" || t.userId !== actor.userId).length;
  const waiting = [
    inbox.requests > 0 && { href: "/inbox", text: `${inbox.requests} new ${inbox.requests === 1 ? "request" : "requests"} from customers` },
    inbox.messages > 0 && { href: "/inbox?view=messages", text: `${inbox.messages} ${inbox.messages === 1 ? "customer" : "customers"} wrote to you` },
    decide > 0 && { href: "/team/time-off", text: `${decide} time off ${decide === 1 ? "request" : "requests"} to answer` },
    approved > 0 && { href: "/estimates?view=approved", text: `${approved} approved ${approved === 1 ? "estimate has" : "estimates have"} no job or invoice yet` },
    jobsWaiting > 0 && { href: "/jobs?view=unscheduled", text: `${jobsWaiting} ${jobsWaiting === 1 ? "job needs" : "jobs need"} a date` },
    overdue > 0 && { href: "/invoices?view=overdue", text: `${overdue} ${overdue === 1 ? "invoice is" : "invoices are"} overdue` },
  ].filter((w) => !!w);
  const active = team.filter((t) => t.status === "active").length;
  const steps = [
    ...(manages
      ? [
          { done: !!m.logo, label: "Add your logo", detail: "It appears here and on your team's sign-in page.", href: "/settings" },
          { done: !!(m.settings.supportEmail || m.settings.supportPhone), label: "Add your contact details", detail: "How people reach your business.", href: "/settings" },
          { done: active > 1 || invited.length > 0, label: "Invite your team", detail: active > 1 ? `${active} people have joined.` : invited.length ? `${invited.length} waiting to accept.` : "Give each person their own sign-in.", href: "/team" },
        ]
      : []),
    { done: m.session.hasMfa, label: "Turn on two-step sign-in", detail: "Protects your account if your password is stolen.", href: "/account" },
  ];
  const left = steps.filter((s) => !s.done).length;
  return (
    <>
      <PageTitle title={`Hello, ${first}`} />
      {running && <p className="mb-8 rounded-md bg-warn-wash px-4 py-3 text-warn">You&apos;re clocked in on <Link href={`/jobs/${running.jobId}`} className="font-semibold underline">{running.title}</Link>.</p>}
      {visits && (
        <section className="mb-10">
          <h2 className="mb-2 font-semibold">Your schedule today</h2>
          {visits.length ? (
            <ul className="border-t border-line">
              {visits.map((v) => <li key={v.id} className="border-b border-line py-3"><p className="text-sm text-soft">{visitTime(v, m.settings.timezone)}</p><p><Link href={visitHref(v)} className="link">{v.title}</Link>, {v.who}</p>{v.address && <p className="text-sm text-soft">{v.address}</p>}</li>)}
            </ul>
          ) : <p className="text-soft">Nothing is booked for you today. <Link href="/schedule" className="link">See the week</Link></p>}
        </section>
      )}
      {waiting.length > 0 && <section className="mb-10"><h2 className="mb-2 font-semibold">Waiting for someone</h2><ul className="space-y-1">{waiting.map((w) => <li key={w.href}><Link href={w.href} className="link">{w.text}</Link></li>)}</ul></section>}
      {tasks.length > 0 && <section className="mb-10"><h2 className="mb-2 font-semibold">Your tasks</h2><ul className="divide-y divide-line border-y border-line">{tasks.map((t) => <TaskRow key={t.id} t={t} today={today} me={actor.userId} editable={m.status === "active"} />)}</ul></section>}
      {due && (
        <section className="mb-10">
          <h2 className="mb-2 font-semibold">Follow-ups due</h2>
          {due.length ? <ul className="border-y border-line py-2">{due.map((f) => <FollowUpRow key={f.id} f={f} today={today} editable={m.status === "active"} showSubject />)}</ul> : <p className="text-soft">Nothing due today. Follow-ups you plan on a customer or lead show up here on the day.</p>}
        </section>
      )}
      <h2 className="mb-3 font-semibold">{left ? `${left === 1 ? "One thing" : `${left} things`} left to set up` : "Everything is set up"}</h2>
      <ul className="border-t border-line">
        {steps.map((s) => (
          <li key={s.label} className="flex items-start gap-3 border-b border-line py-4">
            {s.done ? <CircleCheck className="mt-0.5 shrink-0 text-good" size={20} aria-label="Done" /> : <Circle className="mt-0.5 shrink-0 text-field" size={20} aria-label="To do" />}
            <div>
              {s.done ? <p className="font-semibold text-soft">{s.label}</p> : <Link href={s.href} className="link">{s.label}</Link>}
              <p className="text-sm text-soft">{s.detail}</p>
            </div>
          </li>
        ))}
      </ul>
      <dl className="mt-10 grid gap-x-10 gap-y-5 sm:grid-cols-3">
        <div><dt className="text-sm text-soft">Business</dt><dd className="font-semibold">{m.legalName}</dd></div>
        <div><dt className="text-sm text-soft">Your role</dt><dd className="font-semibold">{ROLE_INFO[m.role].label}</dd></div>
        {manages && <div><dt className="text-sm text-soft">Time zone</dt><dd className="font-semibold">{m.settings.timezone.replaceAll("_", " ")}, {day(new Date(), m.settings.timezone)}</dd></div>}
      </dl>
    </>
  );
}
