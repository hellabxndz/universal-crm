import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { book } from "../jobs/actions";
import { Empty, Panel } from "@/components/record";
import { PageTitle, withQuery } from "@/components/shell";
import { VisitActions, visitHref } from "@/components/work";
import { ScheduleBoard, VisitDialog, type Column, type VisitCard } from "@/components/work-client";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { clock, plusDays, todayIn } from "@/lib/format";
import { dateOnly, isId } from "@/lib/input";
import { awayBetween } from "@/lib/people/hours";
import { listJobs } from "@/lib/work/jobs";
import { listSchedule } from "@/lib/work/schedule";
import { listAssignable } from "@/lib/workspace/people";

export const metadata: Metadata = { title: "Schedule" };
type Query = { date?: string; view?: string; person?: string };

const label = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(new Date(`${d}T00:00:00Z`));
const monday = (d: string) => plusDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));

export default async function SchedulePage({ searchParams }: { searchParams: Promise<Query> }) {
  const m = await requirePage("jobs.view");
  const s = await searchParams;
  const actor = readerOf(m);
  const tz = m.settings.timezone;
  const today = todayIn(tz);
  const date = dateOnly.safeParse(s.date).success ? s.date! : today;
  const edits = allowed(m, "jobs.edit");
  const edit = edits && m.status === "active";
  const day = s.view === "day";
  const [from, to] = day ? [date, date] : [monday(date), plusDays(monday(date), 6)];
  const person = edits && (s.person === "none" || (s.person && isId(s.person))) ? s.person : undefined;
  const [visits, people, waiting, away] = await Promise.all([listSchedule(actor, from, to, person), edits ? listAssignable(actor, "jobs.view") : [], edit ? listJobs(actor, "unscheduled") : null, allowed(m, "staff.own") ? awayBetween(actor, from, to) : []]);

  const byPerson = day && edits;
  const extra = visits.flatMap((v) => v.people).filter((p) => !people.some((x) => x.userId === p.id));
  const columns: Column[] = byPerson
    ? [{ key: "none", label: "Nobody assigned" }, ...people.map((p) => ({ key: p.userId, label: p.name })), ...[...new Map(extra.map((p) => [p.id, { key: p.id, label: p.name }])).values()]].filter((c) => !person || c.key === person || visits.some((v) => v.people.some((p) => p.id === c.key)))
    : Array.from({ length: day ? 1 : 7 }, (_, i) => plusDays(from, i)).map((d) => ({ key: d, label: label(d, { weekday: "short", month: "short", day: "numeric" }), now: d === today, href: withQuery("/schedule", { view: "day", date: d, person: s.person }) }));
  const cards: VisitCard[] = visits.flatMap((v) => {
    const first = todayIn(tz, v.startsAt), last = todayIn(tz, new Date(v.endsAt.getTime() - 1));
    const where = byPerson ? (v.people.length ? v.people.map((p) => p.id) : ["none"]) : columns.map((c) => c.key).filter((d) => d >= first && d <= last);
    return where.map((column) => ({
      id: v.id, column, title: v.title, href: visitHref(v), who: v.who, place: v.address, people: v.people.map((p) => p.name).join(", "), done: v.jobStatus === "completed", continues: !byPerson && column !== first,
      time: !byPerson && column !== first ? `Until ${column === last ? clock(v.endsAt, tz) : "a later day"}` : `${clock(v.startsAt, tz)} to ${first === last ? clock(v.endsAt, tz) : label(todayIn(tz, v.endsAt), { month: "short", day: "numeric" })}`,
      dialog: edit && v.jobStatus !== "completed" ? <VisitActions v={v} people={people} timeZone={tz} /> : null,
    }));
  });
  const step = day ? 1 : 7;
  const go = (d: string) => withQuery("/schedule", { date: d, view: day ? "day" : undefined, person: s.person });
  const other = withQuery("/schedule", { date, view: day ? undefined : "day", person: s.person });
  return (
    <>
      <span data-wide hidden />
      <PageTitle title={day ? label(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : `${label(from, { month: "long", day: "numeric" })} to ${label(to, { month: "long", day: "numeric", year: "numeric" })}`} action={edit && <><Link href="/schedule/new" className="btn-plain">New appointment</Link><Link href="/jobs/new" className="btn-primary">New job</Link></>} />
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <nav aria-label="Dates" className="flex flex-wrap gap-2 max-sm:gap-1.5 max-sm:[&>a]:px-3">
          <Link className="btn-plain" href={go(plusDays(date, -step))}>Previous</Link><Link className="btn-plain" href={go(today)}>Today</Link><Link className="btn-plain" href={go(plusDays(date, step))}>Next</Link>
          <Link className="btn-plain" href={other}>{day ? "Show week" : "Show day"}</Link>
        </nav>
        {edits && (
          <Form action="/schedule" className="flex items-end gap-2">
            <input type="hidden" name="date" value={date} />{day && <input type="hidden" name="view" value="day" />}
            <label className="text-sm font-semibold">Show<select name="person" defaultValue={person ?? ""} className="input mt-1 font-normal"><option value="">Everyone</option><option value="none">Nobody assigned</option>{people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}</select></label>
            <button className="btn-plain">Filter</button>
          </Form>
        )}
      </div>
      {!visits.length && !edits && <p className="mb-4 text-soft">Nothing is booked for you {day ? "this day" : "this week"}.</p>}
      {edits && away.length > 0 && <p className="mb-4 text-sm"><span className="font-semibold">Time off: </span>{away.map((a) => `${a.name}${day ? "" : `, ${[...new Set([a.starts_on < from ? from : a.starts_on, a.ends_on > to ? to : a.ends_on])].map((d) => label(d, { weekday: "short" })).join(" to ")}`}`).join("; ")}</p>}
      <ScheduleBoard by={byPerson ? "person" : "day"} columns={columns} cards={cards} editable={edit} />
      {waiting && (
        <div className="mt-8 max-w-3xl">
          <Panel title="Jobs waiting for a date">
            {waiting.rows.length ? (
              <ul className="divide-y divide-line">
                {waiting.rows.slice(0, 10).map((j) => (
                  <li key={j.id} className="flex items-center justify-between gap-4 py-3">
                    <div className="min-w-0"><Link href={`/jobs/${j.id}`} className="link break-words">{j.title}</Link><p className="text-sm text-soft">{j.number}, {j.customer}</p></div>
                    <VisitDialog small trigger="Book" title={`Book ${j.title}`} action={book.bind(null, { type: "job", id: j.id })} values={{ title: "", notes: "", date: date < today ? today : date, time: "09:00", minutes: j.estimatedMinutes ?? 120, people: [] }} people={people} titleHint={j.title} save="Book" />
                  </li>
                ))}
              </ul>
            ) : <Empty>Every open job has a date.</Empty>}
            {waiting.total > 10 && <p className="mt-2"><Link href="/jobs?view=unscheduled" className="link">See all {waiting.total}</Link></p>}
          </Panel>
        </div>
      )}
    </>
  );
}
