import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { checkFollowUp, planFollowUp, removeEntry, removeFollowUp } from "@/app/(workspace)/customers/actions";
import type { FollowUp, NoteSubject, Subject, TimelineItem } from "@/lib/customers/timeline";
import { money, plusDays } from "@/lib/format";
import { METHOD } from "./document";
import { ConfirmForm, Field, Select } from "./form";
import { DoneCheck, LogForm } from "./record-client";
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

export function headline(e: TimelineItem, timezone: string) {
  const d = e.details;
  const at = d.at ? when(new Date(String(d.at)), timezone) : "";
  const sum = () => money(Number(d.amount ?? d.total), String(d.currency));
  const who = Array.isArray(d.who) && d.who.length ? `, ${d.who.join(" and ")}` : "";
  switch (e.kind) {
    case "created": return d.form ? `Lead came in through "${d.form}"` : `Lead added in ${d.stage}`;
    case "stage": return `Moved from ${d.from} to ${d.to}`;
    case "won": return "Lead won";
    case "lost": return `Lead lost: ${d.reason}`;
    case "reopened": return `Lead reopened in ${d.stage}`;
    case "assigned": return d.to ? `Assigned to ${d.to}` : "Assignment removed";
    case "job.created": return "Job created";
    case "job.visit_booked": return `Visit booked for ${at}${who}`;
    case "job.visit_changed": return d.from ? `Visit moved to ${at}${who}` : `Visit on ${at} changed${who}`;
    case "job.visit_cancelled": return `Visit on ${at} cancelled`;
    case "job.started": return "Work started";
    case "job.completed": return `Job completed${d.signer ? `, signed by ${d.signer}` : ""}${d.left ? `, ${d.left} checklist ${d.left === 1 ? "step" : "steps"} not done` : ""}`;
    case "job.signed": return `Signed off by ${d.signer}`;
    case "job.reopened": return "Job reopened";
    case "job.cancelled": return "Job cancelled";
    case "estimate.created": return d.copy ? `Estimate copied from ${d.copy}` : "Estimate started";
    case "estimate.revised": return `Estimate changed, now ${sum()}`;
    case "estimate.sent": return `Estimate for ${sum()} sent${d.to ? ` to ${d.to}` : ""}`;
    case "estimate.approved": return `Estimate approved by ${d.by}${d.staff ? "" : " online"}`;
    case "estimate.declined": return `Estimate declined by ${d.by}${d.staff ? "" : " online"}`;
    case "invoice.issued": return `Invoice for ${sum()} issued${d.to ? ` and sent to ${d.to}` : ""}`;
    case "invoice.resent": return `Invoice sent again${d.to ? ` to ${d.to}` : ""}`;
    case "invoice.reminded": return `Payment reminder sent to ${d.to}`;
    case "invoice.paid": return `${sum()} received, ${METHOD[String(d.method)] ?? d.method}`;
    case "invoice.refunded": return `${sum()} refunded`;
    case "invoice.voided": return "Invoice voided";
    case "portal.message": return "Message in the portal";
    case "portal.request": return "Asked for work in the portal";
    case "agreement.sent": return `"${d.title}" sent to sign`;
    case "agreement.signed": return `"${d.title}" signed`;
    case "agreement.declined": return `"${d.title}" declined`;
    default: return KIND[e.kind] ?? e.kind;
  }
}

export function Timeline({ subject, items, today, timezone, me, canDeleteAny, editable }: { subject: NoteSubject; items: TimelineItem[]; today: string; timezone: string; me: string; canDeleteAny: boolean; editable: boolean }) {
  return (
    <section aria-label="History">
      {editable && <div className="mb-6"><LogForm subject={subject} today={today} /></div>}
      <ol className="border-t border-line">
        {items.map((e) => (
          <li key={`${e.id}${e.kind}`} className="border-b border-line py-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <p className={e.type === "entry" ? "font-semibold" : ""}>
                {headline(e, timezone)}
                {e.direction && <span className="font-normal text-soft"> {e.direction === "in" ? <ArrowDownLeft size={14} className="inline" aria-hidden /> : <ArrowUpRight size={14} className="inline" aria-hidden />} {e.direction === "in" ? "from them" : "from us"}</span>}
                {e.on_type && e.on_id !== subject.id && <> <Link href={`/${e.on_type}s/${e.on_id}`} className="link text-sm">{e.on_name}</Link></>}
              </p>
              <p className="text-sm text-soft">{when(e.at, timezone)}</p>
            </div>
            {(e.body ?? e.details.note) != null && <p className="mt-1 max-w-prose break-words whitespace-pre-wrap">{e.body ?? String(e.details.note)}</p>}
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
      <DoneCheck action={checkFollowUp.bind(null, f.id)} done={!!f.completedAt} title={f.title} disabled={!editable} />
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
