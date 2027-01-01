"use client";

import { createContext, startTransition, useActionState, useContext, useId, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { Check, Copy } from "lucide-react";
import type { Action, ActionState } from "@/lib/action";

// Form submits by hand, which useFormStatus doesn't see, so it says itself when it is busy.
const Busy = createContext(false);

export function Submit({ children, className = "btn-primary" }: { children: React.ReactNode; className?: string }) {
  const status = useFormStatus();
  const pending = useContext(Busy) || status.pending;
  return <button type="submit" className={className} disabled={pending} aria-busy={pending}>{children}</button>;
}

export function Notice({ state }: { state: ActionState }) {
  if (state?.error) return <p role="alert" className="rounded-md bg-bad-wash px-3 py-2 text-bad">{state.error}</p>;
  if (state?.message || state?.link)
    return (
      <div role="status" className="space-y-2 rounded-md bg-good-wash px-3 py-2 text-good">
        {state.message && <p>{state.message}</p>}
        {state.link && <CopyText text={state.link} />}
      </div>
    );
  return null;
}

/** Keeps what was typed when the server refuses it; React would otherwise reset the form. */
export function Form({ action, children, className = "space-y-5", clearWhenSaved }: { action: Action; children: React.ReactNode; className?: string; clearWhenSaved?: boolean }) {
  const ref = useRef<HTMLFormElement>(null);
  const [state, submit, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const next = await action(prev, fd);
    if (next?.ok && clearWhenSaved) ref.current?.reset();
    return next;
  }, null);
  return (
    <form
      ref={ref}
      action={submit}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => submit(data));
      }}
      className={className}
    >
      <Busy value={pending}>{children}</Busy>
      <Notice state={state} />
    </form>
  );
}

export function Field({ label, hint, name, ...input }: { label: string; hint?: React.ReactNode; name: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-semibold">{label}</label>
      <input id={id} name={name} className="input" aria-describedby={hint ? `${id}-h` : undefined} {...input} />
      {hint && <p id={`${id}-h`} className="mt-1 text-sm text-soft">{hint}</p>}
    </div>
  );
}

export function Select({ label, hint, name, options, ...rest }: { label: string; hint?: React.ReactNode; name: string; options: readonly (readonly [string, string])[] } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-semibold">{label}</label>
      <select id={id} name={name} className="input" aria-describedby={hint ? `${id}-h` : undefined} {...rest}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {hint && <p id={`${id}-h`} className="mt-1 text-sm text-soft">{hint}</p>}
    </div>
  );
}

export function TextArea({ label, hint, name, hideLabel, ...rest }: { label: string; hint?: React.ReactNode; name: string; hideLabel?: boolean } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "mb-1 block font-semibold"}>{label}</label>
      <textarea id={id} name={name} rows={3} className="input" aria-describedby={hint ? `${id}-h` : undefined} {...rest} />
      {hint && <p id={`${id}-h`} className="mt-1 text-sm text-soft">{hint}</p>}
    </div>
  );
}

export function CopyText({ text, label = "Link" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <input readOnly value={text} aria-label={label} className="input min-w-0 flex-1" onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="btn-plain" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}>
        {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** A button that opens a dialog: a form, or a question naming the consequence before anything happens. */
export function ConfirmForm({ action, trigger, title, body, confirm, cancel = "Keep as is", danger, primary, children, small, link }: { action: Action; trigger: React.ReactNode; title: string; body?: string; confirm: string; cancel?: string; danger?: boolean; primary?: boolean; small?: boolean; link?: boolean; children?: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const titleId = useId();
  const [state, submit, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const next = await action(prev, fd);
    if (next?.ok) {
      ref.current?.close();
      form.current?.reset();
    }
    return next;
  }, null);
  const look = danger ? "btn-danger" : primary ? "btn-primary" : "btn-plain";
  return (
    <>
      <button type="button" className={link ? "link cursor-pointer text-sm" : `${look} ${small ? "btn-sm" : ""}`} onClick={() => ref.current?.showModal()}>{trigger}</button>
      <dialog ref={ref} aria-labelledby={titleId} className="m-auto w-full max-w-md rounded-lg p-6 text-left text-[15px] font-normal whitespace-normal text-ink shadow-xl backdrop:bg-ink/40">
        {/* Submitted by hand, as in Form, so a refused form keeps what was typed. */}
        <form
          ref={form}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            startTransition(() => submit(data));
          }}
        >
          <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
          {body && <p className="text-soft">{body}</p>}
          {children}
          {state?.error && <Notice state={state} />}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-plain" onClick={() => ref.current?.close()}>{cancel}</button>
            <button type="submit" disabled={pending} aria-busy={pending} className={danger ? "btn bg-bad text-white hover:brightness-92" : "btn-primary"}>{confirm}</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
