import type { JobStatus } from "@/db/schema";
import { cancelVisit, changeVisit } from "@/app/(workspace)/jobs/actions";
import { clock, timeIn, todayIn } from "@/lib/format";
import type { Visit } from "@/lib/work/schedule";
import { ConfirmForm, Field, Select, TextArea } from "./form";
import { peopleOptions } from "./record";
import { Tag } from "./shell";
import { VisitDialog, type VisitValues } from "./work-client";

const STATUS = { open: ["quiet", "Not started"], in_progress: ["warn", "In progress"], completed: ["good", "Completed"], cancelled: ["bad", "Cancelled"] } as const;
export const JobTag = ({ status }: { status: JobStatus }) => <Tag tone={STATUS[status][0]}>{STATUS[status][1]}</Tag>;

export const visitHref = (v: Visit) => `/${v.target.type}s/${v.target.id}`;
export const visitDay = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric" }).format(d);
export function visitTime(v: Pick<Visit, "startsAt" | "endsAt">, timeZone: string) {
  const sameDay = todayIn(timeZone, v.startsAt) === todayIn(timeZone, v.endsAt);
  return `${clock(v.startsAt, timeZone)} to ${sameDay ? "" : `${visitDay(v.endsAt, timeZone)}, `}${clock(v.endsAt, timeZone)}`;
}

type People = { userId: string; name: string }[];
/** What the dialog starts from, with anyone who has since lost access kept on the list until unticked. */
const ofVisit = (v: Visit, timeZone: string): VisitValues => ({
  title: v.ownTitle ?? "", notes: v.notes ?? "", date: todayIn(timeZone, v.startsAt), time: timeIn(timeZone, v.startsAt), minutes: Math.round((v.endsAt.getTime() - v.startsAt.getTime()) / 60_000), people: v.people.map((p) => p.id),
});
export function VisitActions({ v, people, timeZone }: { v: Visit; people: People; timeZone: string }) {
  const all = [...people, ...v.people.filter((p) => !people.some((x) => x.userId === p.id)).map((p) => ({ userId: p.id, name: `${p.name} (no access)` }))];
  return (
    <div className="flex gap-4">
      <VisitDialog link trigger="Change" title="Change appointment" action={changeVisit.bind(null, v.id)} values={ofVisit(v, timeZone)} people={all} needsTitle={v.target.type !== "job"} titleHint={v.target.type === "job" ? v.title : undefined} save="Save" />
      <ConfirmForm link danger action={cancelVisit.bind(null, v.id)} trigger="Cancel" title="Cancel this appointment?" body={`${v.title}, ${visitDay(v.startsAt, timeZone)} at ${clock(v.startsAt, timeZone)}. It comes off the calendar. Nobody is notified automatically.`} confirm="Cancel appointment" />
    </div>
  );
}

/** The visits of one record, newest first. */
export function VisitList({ visits, people, timeZone, editable, showTitle }: { visits: Visit[]; people: People; timeZone: string; editable: boolean; showTitle?: boolean }) {
  return (
    <ul className="space-y-3">
      {visits.map((v) => (
        <li key={v.id}>
          <p className="font-semibold">{visitDay(v.startsAt, timeZone)}</p>
          <p>{visitTime(v, timeZone)}</p>
          {(showTitle || v.ownTitle) && <p className="break-words">{v.title}</p>}
          <p className={v.people.length ? "text-sm text-soft" : "text-sm font-semibold text-warn"}>{v.people.map((p) => p.name).join(", ") || "Nobody assigned"}</p>
          {v.notes && <p className="text-sm whitespace-pre-wrap text-soft">{v.notes}</p>}
          {editable && (v.jobStatus === null || v.jobStatus === "open" || v.jobStatus === "in_progress") && <VisitActions v={v} people={people} timeZone={timeZone} />}
        </li>
      ))}
    </ul>
  );
}

export const TimeFields = ({ date, from, to, people }: { date: string; from?: string; to?: string; people?: { list: People; me: string } }) => (
  <>
    {people && <Select label="Who worked" name="userId" defaultValue={people.me} options={peopleOptions(people.list, "Choose a person").slice(1)} />}
    <Field label="Date" name="date" type="date" required defaultValue={date} />
    <div className="grid grid-cols-2 gap-3">
      <Field label="Started" name="from" type="time" required defaultValue={from} />
      <Field label="Finished" name="to" type="time" required defaultValue={to} />
    </div>
  </>
);

type JobValues = { title: string; addressId: string | null; scope: string | null; instructions: string | null; customerInstructions: string | null; estimatedMinutes: number | null };
type Address = { id: string; label: string | null; line1: string; city: string | null };
export function JobFields({ values: v, addresses, checklists }: { values?: Partial<JobValues>; addresses: Address[]; checklists?: { key: string; name: string }[] }) {
  return (
    <>
      <Field label="What the job is" name="title" required maxLength={160} defaultValue={v?.title} placeholder="Replace kitchen faucet" />
      <Select label="Where" name="addressId" defaultValue={v?.addressId ?? ""} hint={addresses.length ? undefined : "Add an address on the customer's record to choose it here."}
        options={[["", "No address"], ...addresses.map((a) => [a.id, [a.label, a.line1, a.city].filter(Boolean).join(", ")] as const)]} />
      <TextArea label="Work to do" name="scope" rows={5} maxLength={10000} defaultValue={v?.scope ?? ""} hint="The customer can read this on their work order and in the customer portal." />
      <TextArea label="What the customer asked for" name="customerInstructions" maxLength={5000} defaultValue={v?.customerInstructions ?? ""} placeholder="Call before arriving, keep the dog inside" />
      <TextArea label="Notes for the crew" name="instructions" maxLength={5000} defaultValue={v?.instructions ?? ""} hint="Tools, parts and anything the customer shouldn't see. Never printed on their copy." />
      <div className="max-w-44"><Field label="Estimated hours" name="estimatedHours" inputMode="decimal" defaultValue={v?.estimatedMinutes ? String(Math.round(v.estimatedMinutes / 0.6) / 100) : ""} /></div>
      {checklists && checklists.length > 0 && <Select label="Checklist" name="checklist" defaultValue="" options={[["", "None"], ...checklists.map((c) => [c.key, c.name] as const)]} />}
    </>
  );
}
