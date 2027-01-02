"use client";

import Link from "next/link";
import { startTransition, useActionState, useId, useOptimistic, useRef, useState, useTransition } from "react";
import { Play, Printer, Square } from "lucide-react";
import { clockIn, complete, moveVisit, signOff, startWith, tickStep } from "@/app/(workspace)/jobs/actions";
import type { Action, ActionState } from "@/lib/action";
import { duration } from "@/lib/format";
import { CustomerPicker } from "./customer-form";
import { Field, Form, Notice, Submit, TextArea } from "./form";

export type VisitValues = { title: string; notes: string; date: string; time: string; minutes: number; people: string[] };
type Person = { userId: string; name: string };
const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240, 300, 360, 420, 480, 600, 720];

/** Date, time, length, people and notes. Says who is already busy before booking over them. */
export function VisitForm({ action, values, people, titleHint, needsTitle, save, cancel, children }: { action: Action; values: VisitValues; people: Person[]; titleHint?: string; needsTitle?: boolean; save: string; cancel?: React.ReactNode; children?: React.ReactNode }) {
  const [state, submit, pending] = useActionState(action, null as ActionState);
  // A warning is about the times that were checked, so changing anything takes it away.
  const [edited, setEdited] = useState(false);
  const clash = !edited && state?.conflicts?.length ? state.conflicts : null;
  const lengths = LENGTHS.includes(values.minutes) ? LENGTHS : [...LENGTHS, values.minutes].sort((a, b) => a - b);
  const ids = useId();
  return (
    <form className="space-y-4" onChange={() => setEdited(true)}
      onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter); setEdited(false); startTransition(() => submit(fd)); }}>
      {children}
      <Field label={needsTitle ? "What it's for" : "What this visit is for"} name="title" maxLength={160} required={needsTitle} defaultValue={values.title} placeholder={titleHint} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date" name="date" type="date" required defaultValue={values.date} />
        <Field label="Start" name="time" type="time" required defaultValue={values.time} />
      </div>
      <div>
        <label htmlFor={`${ids}-l`} className="mb-1 block font-semibold">How long</label>
        <select id={`${ids}-l`} name="minutes" defaultValue={values.minutes} className="input">{lengths.map((n) => <option key={n} value={n}>{duration(n)}</option>)}</select>
      </div>
      <fieldset>
        <legend className="mb-1 font-semibold">Who goes</legend>
        <div className="max-h-44 overflow-y-auto rounded-md border border-line px-3 py-1">
          {people.map((p) => <label key={p.userId} className="flex items-center gap-2 py-1.5"><input type="checkbox" name="people" value={p.userId} defaultChecked={values.people.includes(p.userId)} className="size-4 accent-(--brand-ink)" />{p.name}</label>)}
        </div>
      </fieldset>
      <TextArea label="Notes for this visit" name="notes" maxLength={2000} rows={2} defaultValue={values.notes} />
      {clash && (
        <div role="alert" className="rounded-md bg-warn-wash px-3 py-2 text-warn">
          <p className="font-semibold">Not free then</p>
          <ul>{clash.map((c) => <li key={c}>{c}</li>)}</ul>
        </div>
      )}
      {state?.error && <Notice state={state} />}
      <div className="flex justify-end gap-2">
        {cancel}
        {clash ? <button type="submit" name="anyway" value="1" disabled={pending} className="btn-primary">Book anyway</button> : <button type="submit" disabled={pending} aria-busy={pending} className="btn-primary">{save}</button>}
      </div>
    </form>
  );
}

export function VisitDialog({ action, trigger, title, small, link, primary, ...form }: Omit<React.ComponentProps<typeof VisitForm>, "cancel"> & { trigger: string; title: string; small?: boolean; link?: boolean; primary?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [open, setOpen] = useState(0);
  return (
    <>
      <button type="button" className={link ? "link cursor-pointer text-sm" : `${primary ? "btn-primary" : "btn-plain"} ${small ? "btn-sm" : ""}`} onClick={() => { setOpen((n) => n + 1); ref.current?.showModal(); }}>{trigger}</button>
      <dialog ref={ref} aria-labelledby={id} className="m-auto w-full max-w-md rounded-lg p-6 text-left text-[15px] font-normal whitespace-normal text-ink shadow-xl backdrop:bg-ink/40">
        <h2 id={id} className="mb-4 text-lg font-semibold">{title}</h2>
        {/* A new form each time it opens, so it starts from what is saved now. */}
        {open > 0 && <VisitForm key={open} {...form} action={async (prev, fd) => { const r = await action(prev, fd); if (r?.ok && !r.conflicts) ref.current?.close(); return r; }} cancel={<button type="button" className="btn-plain" onClick={() => ref.current?.close()}>Cancel</button>} />}
      </dialog>
    </>
  );
}

// -------------------------------------------------------------------------- calendar

export type VisitCard = { id: string; column: string; time: string; title: string; href: string; who: string; place: string | null; people: string; done: boolean; continues: boolean; dialog: React.ReactNode };
export type Column = { key: string; label: string; href?: string; now?: boolean };

/** Drag a visit to another day, or to another person. The dialog on each visit does the same from a keyboard. */
export function ScheduleBoard({ by, columns, cards, editable }: { by: "day" | "person"; columns: Column[]; cards: VisitCard[]; editable: boolean }) {
  const [shown, move] = useOptimistic(cards, (all: VisitCard[], m: { id: string; from: string; to: string }) => all.map((c) => (c.id === m.id && c.column === m.from ? { ...c, column: m.to } : c)));
  const [pending, start] = useTransition();
  const [over, setOver] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ error?: string; conflicts?: string[]; again?: () => void } | null>(null);
  const go = (id: string, from: string, to: string, anyway = false) => {
    if (from === to) return;
    setAsked(null);
    const person = (k: string) => (k === "none" ? null : k);
    start(async () => {
      move({ id, from, to });
      const r = await moveVisit(id, by === "day" ? { date: to } : { from: person(from), to: person(to) }, anyway);
      if (r?.error) setAsked({ error: r.error });
      else if (r?.conflicts) setAsked({ conflicts: r.conflicts, again: () => go(id, from, to, true) });
    });
  };
  return (
    <>
      {asked && (
        <div role="alert" className={`mb-4 rounded-md px-4 py-3 ${asked.error ? "bg-bad-wash text-bad" : "bg-warn-wash text-warn"}`}>
          {asked.error ?? <><p className="font-semibold">Not moved: someone isn&apos;t free then</p>{asked.conflicts!.map((c) => <p key={c}>{c}</p>)}</>}
          {asked.again && <div className="mt-2 flex gap-2"><button type="button" className="btn-plain btn-sm" disabled={pending} onClick={asked.again}>Move it anyway</button><button type="button" className="btn-plain btn-sm" onClick={() => setAsked(null)}>Leave it</button></div>}
        </div>
      )}
      <div className="grid gap-x-2 max-lg:divide-y max-lg:divide-line lg:auto-cols-fr lg:grid-flow-col lg:overflow-x-auto lg:pb-3">
        {columns.map((col) => {
          const mine = shown.filter((c) => c.column === col.key);
          return (
            <section key={col.key} aria-label={col.label} className={`rounded-lg max-lg:rounded-none max-lg:py-3 lg:min-h-96 lg:min-w-36 lg:p-2 ${over === col.key ? "bg-brand/10 outline-2 outline-brand-ink/40" : "lg:bg-wash"}`}
              onDragOver={(e) => { if (editable) { e.preventDefault(); setOver(col.key); } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
              onDrop={(e) => { e.preventDefault(); setOver(null); const [id, from] = e.dataTransfer.getData("text/visit").split(" "); if (id && from) go(id, from, col.key); }}>
              <h2 className={`pb-2 font-semibold lg:px-1 lg:pt-1 ${col.now ? "text-brand-ink" : ""}`}>{col.href ? <Link href={col.href} className="hover:underline">{col.label}</Link> : col.label}{col.now && by === "day" && <span className="font-normal"> today</span>}</h2>
              {mine.length ? (
                <ul className="space-y-2">
                  {mine.map((c) => (
                    <li key={c.id} draggable={editable && !c.continues} onDragStart={(e) => { e.dataTransfer.setData("text/visit", `${c.id} ${c.column}`); e.dataTransfer.effectAllowed = "move"; }}
                      className={`rounded-md border border-line bg-white p-2.5 text-sm ${editable && !c.continues ? "lg:cursor-grab lg:active:cursor-grabbing" : ""}`}>
                      <p className={c.done ? "text-soft" : "font-semibold"}>{c.time}{c.done && ", done"}</p>
                      <Link href={c.href} draggable={false} className="link block break-words">{c.title}</Link>
                      <p className="break-words">{c.who}</p>
                      {c.place && <p className="break-words text-soft">{c.place}</p>}
                      {by === "day" && <p className={c.people ? "text-soft" : "font-semibold text-warn"}>{c.people || "Nobody assigned"}</p>}
                      {c.dialog}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-soft lg:px-1">Nothing booked</p>}
            </section>
          );
        })}
      </div>
    </>
  );
}

// ------------------------------------------------------------------------ field work

export function ClockButton({ jobId, running, large }: { jobId: string; running: boolean; large?: boolean }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <div className={large ? "flex-1" : ""}>
      <button type="button" disabled={pending} aria-busy={pending} className={`${running ? "btn-plain" : "btn-primary"} ${large ? "h-12 w-full" : ""}`} onClick={() => start(async () => setError((await clockIn(jobId, !running))?.error))}>
        {running ? <Square size={16} aria-hidden /> : <Play size={16} aria-hidden />}{running ? "Stop work" : "Start work"}
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}
    </div>
  );
}

export function StepCheck({ id, label, done, by, disabled }: { id: string; label: string; done: boolean; by: string | null; disabled: boolean }) {
  const [shown, setShown] = useOptimistic(done);
  const [error, setError] = useState<string>();
  const [, start] = useTransition();
  return (
    <label className="flex min-h-11 flex-1 items-start gap-3 py-2.5">
      <input type="checkbox" checked={shown} disabled={disabled} className="mt-0.5 size-5 shrink-0 accent-(--brand-ink)" onChange={(e) => { const next = e.target.checked; start(async () => { setShown(next); setError((await tickStep(id, next))?.error); }); }} />
      <span className="min-w-0 break-words">{label}{done && by && <span className="block text-sm text-soft">{by}</span>}{error && <span role="alert" className="block text-sm text-bad">{error}</span>}</span>
    </label>
  );
}

const W = 600, H = 180;
/** A finger-drawn signature, kept as whole-number points. Optional: the typed name is what counts. */
export function SignaturePad({ name, label = "Signature, if they want to draw one" }: { name: string; label?: string }) {
  const [path, setPath] = useState("");
  const last = useRef<[number, number] | null>(null);
  const at = (e: React.PointerEvent<SVGSVGElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    const fit = (v: number, max: number) => Math.round(Math.min(max, Math.max(0, v)));
    return [fit(((e.clientX - r.left) / r.width) * W, W), fit(((e.clientY - r.top) / r.height) * H, H)];
  };
  return (
    <div>
      <input type="hidden" name={name} value={path} />
      <div className="mb-1 flex items-baseline justify-between"><span className="font-semibold">{label}</span>{path && <button type="button" className="link cursor-pointer text-sm" onClick={() => setPath("")}>Clear</button>}</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={path ? "Signature drawn" : "Signature area, empty"} className="w-full cursor-crosshair touch-none rounded-md border border-field bg-white"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); const [x, y] = (last.current = at(e)); setPath((p) => `${p}${p && " "}M${x} ${y} L${x} ${y}`); }}
        onPointerMove={(e) => {
          if (!last.current) return;
          const [x, y] = at(e), [a, b] = last.current;
          if (Math.hypot(x - a, y - b) < 4) return;
          last.current = [x, y];
          setPath((p) => (p.length > 19_900 ? p : `${p} L${x} ${y}`));
        }}
        onPointerUp={() => { last.current = null; }} onPointerCancel={() => { last.current = null; }}>
        <line x1="30" x2={W - 30} y1={H - 35} y2={H - 35} className="stroke-line" strokeWidth="2" />
        <path d={path} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

const SignFields = ({ required }: { required?: boolean }) => (
  <>
    <Field label="Customer's name" name="signerName" maxLength={160} required={required} autoComplete="off" hint={required ? undefined : "Leave blank if nobody is there to sign. They can sign later."} />
    <SignaturePad name="signature" />
  </>
);

export function CompleteForm({ jobId, left }: { jobId: string; left: number }) {
  return (
    <Form action={complete.bind(null, jobId)} className="max-w-xl space-y-5">
      <TextArea label="What was done" name="report" required maxLength={10000} rows={4} hint="The customer can read this on the completion report and in the customer portal." />
      {left > 0 && <label className="flex items-start gap-2"><input type="checkbox" name="leaveSteps" value="1" className="mt-1 size-4 accent-(--brand-ink)" />Finish with {left} checklist {left === 1 ? "step" : "steps"} not ticked</label>}
      <SignFields />
      <Submit className="btn-primary max-sm:h-12 max-sm:w-full">Complete job</Submit>
    </Form>
  );
}
export const SignOffForm = ({ jobId }: { jobId: string }) => <Form action={signOff.bind(null, jobId)} className="max-w-xl space-y-5"><SignFields required /><Submit>Save sign-off</Submit></Form>;

export const PrintButton = ({ label = "Print or save as PDF" }: { label?: string }) => <button type="button" className="btn-plain print:hidden" onClick={() => window.print()}><Printer size={16} aria-hidden />{label}</button>;

/** The first step of a new job, estimate or invoice, when it wasn't started from a customer. */
export function ChooseCustomer({ path }: { path: Parameters<typeof startWith>[0] }) {
  return (
    <Form action={startWith.bind(null, path)} className="max-w-md space-y-5">
      <CustomerPicker label="Customer" name="customer" />
      <div className="flex items-center gap-5"><Submit>Continue</Submit><Link href="/customers/new" className="link">Add a new customer</Link></div>
    </Form>
  );
}
