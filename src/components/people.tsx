import { checkTask, editTask, removeTask, settleTimeOff, withdrawTimeOff } from "@/app/(workspace)/team/people-actions";
import { allowed, type Member } from "@/lib/auth/context";
import { duration, money, wallClock } from "@/lib/format";
import { WEEKDAYS, type TimeOff } from "@/lib/people/hours";
import type { Performance } from "@/lib/people/performance";
import type { Task } from "@/lib/people/tasks";
import { ConfirmForm, Field, Select, TextArea } from "./form";
import { peopleOptions } from "./record";
import { DoneCheck } from "./record-client";
import { calendarDay, Tabs, Tag } from "./shell";

type Person = { userId: string; name: string };

export const TaskFields = ({ t, people, me }: { t?: Task; people: Person[]; me: string }) => (
  <>
    <Field label="What to do" name="title" required maxLength={200} defaultValue={t?.title} />
    <TextArea label="Details" name="details" maxLength={5000} defaultValue={t?.details ?? ""} />
    <div className="grid grid-cols-2 gap-3">
      <Field label="Due" name="dueOn" type="date" defaultValue={t?.dueOn ?? ""} />
      <Select label="Who" name="assignedTo" required defaultValue={t ? (t.assignedTo ?? "") : me} options={t && !t.assignedTo ? [["", "Choose"], ...people.map((p) => [p.userId, p.name] as const)] : peopleOptions(people, "Choose", t && { id: t.assignedTo, name: t.assignee }).slice(1)} />
    </div>
  </>
);

/** `people` is for editing; without it the row can only be ticked. */
export function TaskRow({ t, today, me, editable, people, manages }: { t: Task; today: string; me: string; editable: boolean; people?: Person[]; manages?: boolean }) {
  const late = !t.completedAt && t.dueOn !== null && t.dueOn < today;
  const due = t.completedAt ? "done" : !t.dueOn ? "no date" : late ? `overdue since ${calendarDay(t.dueOn)}` : t.dueOn === today ? "due today" : `due ${calendarDay(t.dueOn)}`;
  return (
    <li className="flex items-start gap-3 py-3">
      <DoneCheck action={checkTask.bind(null, t.id)} done={!!t.completedAt} title={t.title} disabled={!editable} />
      <div className="min-w-0 flex-1">
        <p className={`break-words ${t.completedAt ? "text-soft line-through" : ""}`}>{t.title}</p>
        {t.details && <p className="max-w-prose text-sm break-words whitespace-pre-wrap text-soft">{t.details}</p>}
        <p className="text-sm text-soft"><span className={late ? "font-semibold text-bad" : ""}>{due}</span>{t.assignedTo !== me && `, for ${t.assignee ?? "nobody"}`}{t.createdBy !== me && t.giver && `, from ${t.giver}`}</p>
      </div>
      {editable && people && !t.completedAt && (manages || t.createdBy === me) && (
        <div className="flex gap-4">
          <ConfirmForm link action={editTask.bind(null, t.id)} trigger="Edit" title="Edit task" confirm="Save" cancel="Cancel"><TaskFields t={t} people={people} me={me} /></ConfirmForm>
          <ConfirmForm link danger action={removeTask.bind(null, t.id)} trigger="Delete" title="Delete this task?" body={t.title} confirm="Delete task" />
        </div>
      )}
    </li>
  );
}

export const TimeOffFields = ({ today }: { today: string }) => (
  <>
    <div className="grid grid-cols-2 gap-3"><Field label="First day" name="startsOn" type="date" required defaultValue={today} /><Field label="Last day" name="endsOn" type="date" hint="Blank for one day" /></div>
    <TextArea label="Note" name="note" maxLength={1000} rows={2} hint="Only you and managers see this." />
  </>
);

export const days = (t: { startsOn: string; endsOn: string }) => (t.startsOn === t.endsOn ? calendarDay(t.startsOn) : `${calendarDay(t.startsOn)} to ${calendarDay(t.endsOn)}`);
const STATUS = { requested: ["warn", "Waiting"], approved: ["good", "Approved"], declined: ["bad", "Declined"], cancelled: ["quiet", "Cancelled"] } as const;

/** `decide` offers the answer, `cancel` the way back out. */
export function TimeOffRow({ t, showName, decide, cancel }: { t: TimeOff; showName?: boolean; decide?: boolean; cancel?: boolean }) {
  const [tone, label] = STATUS[t.status];
  const open = t.status === "requested" || t.status === "approved";
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-3">
      <div className="min-w-0">
        <p>{showName && <span className="font-semibold">{t.name}, </span>}{days(t)} <Tag tone={tone}>{label}</Tag></p>
        {t.note && <p className="max-w-prose text-sm break-words whitespace-pre-wrap text-soft">{t.note}</p>}
        {t.decisionNote && <p className="max-w-prose text-sm break-words text-soft">{t.decider ?? "A manager"}: {t.decisionNote}</p>}
        {showName && open && t.visits > 0 && <p className="text-sm font-semibold text-warn">{t.visits} {t.visits === 1 ? "visit is" : "visits are"} already booked for them then</p>}
      </div>
      <div className="flex gap-2">
        {decide && t.status === "requested" && (
          <>
            <ConfirmForm small action={settleTimeOff.bind(null, t.id, true)} trigger="Approve" title={`Approve ${t.name}'s time off?`} body={`${days(t)}. ${t.visits ? "Visits already booked stay with them until you move them." : "Nothing is booked for them then."}`} confirm="Approve" cancel="Cancel"><Field label="Message" name="note" maxLength={1000} /></ConfirmForm>
            <ConfirmForm small danger action={settleTimeOff.bind(null, t.id, false)} trigger="Decline" title={`Decline ${t.name}'s time off?`} body={days(t)} confirm="Decline" cancel="Cancel"><Field label="Why" name="note" maxLength={1000} /></ConfirmForm>
          </>
        )}
        {cancel && open && !t.past && <ConfirmForm link danger action={withdrawTimeOff.bind(null, t.id)} trigger="Cancel" title="Cancel this time off?" body={days(t)} confirm="Cancel time off" />}
      </div>
    </li>
  );
}

type Week = { weekday: number; starts: string; ends: string }[];
export const WeekView = ({ week }: { week: Week }) => (
  <dl className="grid max-w-sm grid-cols-[8rem_1fr] gap-y-1">
    {WEEKDAYS.map((name, i) => { const d = week.find((w) => w.weekday === i + 1); return <div key={name} className="contents"><dt className="text-soft">{name}</dt><dd className={d ? "" : "text-soft"}>{d ? `${wallClock(d.starts)} to ${wallClock(d.ends)}` : "Off"}</dd></div>; })}
  </dl>
);

export const WeekFields = ({ week }: { week: Week }) => (
  <ul className="space-y-2">
    {WEEKDAYS.map((name, i) => {
      const n = i + 1, d = week.find((w) => w.weekday === n);
      return (
        <li key={name} className="grid grid-cols-[8rem_1fr_auto_1fr] items-center gap-2 max-sm:grid-cols-[1fr_auto_1fr]">
          <label className="flex items-center gap-2 max-sm:col-span-3"><input type="checkbox" name={`on-${n}`} value="1" defaultChecked={!!d} className="size-4 accent-(--brand-ink)" />{name}</label>
          <input type="time" name={`from-${n}`} aria-label={`${name}, start`} defaultValue={d?.starts.slice(0, 5) ?? "09:00"} className="input" /><span className="text-soft">to</span><input type="time" name={`to-${n}`} aria-label={`${name}, finish`} defaultValue={d?.ends.slice(0, 5) ?? "17:00"} className="input" />
        </li>
      );
    })}
  </ul>
);

/** What one person did, without the features that are off. */
export function Numbers({ p, m }: { p: Performance; m: Member }) {
  const on = m.config.modules;
  const rows: [string, React.ReactNode][] = [
    ...(on.jobs.enabled ? [["Jobs finished", p.jobsDone], ["Hours on jobs", duration(p.minutes)], ["Visits", p.visits]] as [string, React.ReactNode][] : []),
    ...(on.sales.enabled && p.role !== "technician" ? [["Leads won", `${p.won} of ${p.won + p.lost} closed`], ["Won value", money(p.wonCents, m.settings.currency)]] as [string, React.ReactNode][] : []),
    ...(on.billing.enabled && p.role !== "technician" ? [["Estimates approved", p.approved ? `${p.approved}, ${money(p.approvedCents, m.settings.currency)}` : 0]] as [string, React.ReactNode][] : []),
    ["Tasks and follow-ups done", p.tasksDone], ["Overdue now", p.tasksLate],
  ];
  return <dl className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-4">{rows.map(([k, v]) => <div key={k}><dt className="text-sm text-soft">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>)}</dl>;
}

export const TeamTabs = ({ m, current }: { m: Member; current: "/team" | "/team/time-off" | "/team/performance" }) =>
  allowed(m, "staff.manage") && <Tabs label="Team" items={([["/team", "People"], ["/team/time-off", "Time off"], ["/team/performance", "Performance"]] as const).map(([href, label]) => ({ href, label, current: href === current }))} />;
