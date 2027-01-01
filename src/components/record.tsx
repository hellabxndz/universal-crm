import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { planFollowUp, removeEntry, removeFollowUp } from "@/app/(workspace)/customers/actions";
import type { FollowUp, Subject, TimelineItem } from "@/lib/customers/timeline";
import { plusDays } from "@/lib/format";
import { ConfirmForm, Field, Select } from "./form";
import { FollowUpCheck, LogForm } from "./record-client";
import { calendarDay, when } from "./shell";

/** A titled block on a record page. */
export function Panel({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-t border-line py-5">
      <div className="mb-2 flex items-center justify-between gap-3"><h2 className="font-semibold">{title}</h2>{action}</div>
      {children}
    </section>
  );
}
export const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-soft">{children}</p>;

const KIND: Record<string, string> = { note: "Note", call: "Phone call", email: "Email", text: "Text message", visit: "Visit" };

function headline(e: TimelineItem) {
  const d = e.details;
  switch (e.kind) {
    case "created": return d.form ? `Lead came in through "${d.form}"` : `Lead added in ${d.stage}`;
    case "stage": return `Moved from ${d.from} to ${d.to}`;
    case "won": return "Lead won";
    case "lost": return `Lead lost: ${d.reason}`;
    case "reopened": return `Lead reopened in ${d.stage}`;
    case "assigned": return d.to ? `Assigned to ${d.to}` : "Assignment removed";
    default: return KIND[e.kind] ?? e.kind;
  }
}

export function Timeline({ subject, items, today, timezone, me, canDeleteAny, editable }: { subject: Subject; items: TimelineItem[]; today: string; timezone: string; me: string; canDeleteAny: boolean; editable: boolean }) {
  return (
    <section aria-label="History">
      {editable && <div className="mb-6"><LogForm subject={subject} today={today} /></div>}
      <ol className="border-t border-line">
        {items.map((e) => (
          <li key={e.id} className="border-b border-line py-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <p className={e.type === "entry" ? "font-semibold" : ""}>
                {headline(e)}
                {e.direction && <span className="font-normal text-soft"> {e.direction === "in" ? <ArrowDownLeft size={14} className="inline" aria-hidden /> : <ArrowUpRight size={14} className="inline" aria-hidden />} {e.direction === "in" ? "from them" : "from us"}</span>}
                {subject.type === "customer" && e.lead_id && <> <Link href={`/leads/${e.lead_id}`} className="link text-sm">{e.lead_name}</Link></>}
              </p>
              <p className="text-sm text-soft">{when(e.at, timezone)}</p>
            </div>
            {(e.body ?? e.details.note) && <p className="mt-1 max-w-prose break-words whitespace-pre-wrap">{e.body ?? e.details.note}</p>}
            <div className="flex items-center gap-4 text-sm text-soft">
              {e.who && <span>{e.who}</span>}
              {editable && e.type === "entry" && (e.author_id === me || canDeleteAny) && <ConfirmForm link action={removeEntry.bind(null, e.id)} trigger="Delete" title="Delete this entry?" body="It is removed from the history for everyone and can't be brought back." confirm="Delete entry" danger />}
            </div>
          </li>
        ))}
      </ol>
      {!items.length && <p className="py-4 text-soft">Nothing logged yet.</p>}
    </section>
  );
}

type Person = { userId: string; name: string };
export const peopleOptions = (people: Person[], nobody: string, keep?: { id: string | null; name: string | null }) => [
  ["", nobody] as const,
  // Someone who has since lost access stays on the record until it is given to someone else.
  ...(keep?.id && !people.some((p) => p.userId === keep.id) ? [[keep.id, `${keep.name} (no access)`] as const] : []),
  ...people.map((p) => [p.userId, p.name] as const),
];

export function FollowUpRow({ f, today, editable, showSubject }: { f: FollowUp; today: string; editable: boolean; showSubject?: boolean }) {
  const late = !f.completedAt && f.dueOn < today;
  return (
    <li className="flex items-start gap-3 py-2">
      <FollowUpCheck id={f.id} done={!!f.completedAt} title={f.title} disabled={!editable} />
      <div className="min-w-0 flex-1">
        <p className={`break-words ${f.completedAt ? "text-soft line-through" : ""}`}>{f.title}</p>
        <p className="text-sm text-soft">
          {showSubject && <><Link className="link" href={f.leadId ? `/leads/${f.leadId}` : `/customers/${f.customerId}`}>{f.leadName ?? f.customerName}</Link>, </>}
          <span className={late ? "font-semibold text-bad" : ""}>{f.completedAt ? "done" : late ? `overdue since ${calendarDay(f.dueOn)}` : f.dueOn === today ? "due today" : `due ${calendarDay(f.dueOn)}`}</span>
          {f.assignee ? `, ${f.assignee}` : ", nobody assigned"}
        </p>
      </div>
      {editable && !showSubject && <ConfirmForm link action={removeFollowUp.bind(null, f.id)} trigger="Delete" title="Delete this follow-up?" confirm="Delete follow-up" danger />}
    </li>
  );
}

export function FollowUps({ subject, items, people, today, me, editable }: { subject: Subject; items: FollowUp[]; people: Person[]; today: string; me: string; editable: boolean }) {
  return (
    <Panel
      title="Follow-ups"
      action={editable && (
        <ConfirmForm small action={planFollowUp.bind(null, subject)} trigger="Add" title="Add a follow-up" confirm="Add follow-up" cancel="Cancel">
          <Field label="What to do" name="title" required maxLength={200} placeholder="Call about the estimate" />
          <Field label="Due" name="dueOn" type="date" required defaultValue={plusDays(today, 1)} />
          <Select label="Who" name="assignedTo" defaultValue={me} options={peopleOptions(people, "Anyone")} />
        </ConfirmForm>
      )}
    >
      {items.length ? <ul className="-my-2">{items.map((f) => <FollowUpRow key={f.id} f={f} today={today} editable={editable} />)}</ul> : <Empty>None planned.</Empty>}
    </Panel>
  );
}
