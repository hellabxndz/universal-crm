"use client";

import { startTransition, useActionState, useId, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { Check, Copy } from "lucide-react";
import type { Action, ActionState } from "@/lib/action";

export function Submit({ children, className = "btn-primary" }: { children: React.ReactNode; className?: string }) {
  const { pending } = useFormStatus();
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
export function Form({ action, children, className = "space-y-5" }: { action: Action; children: React.ReactNode; className?: string }) {
  const [state, submit] = useActionState(action, null);
  return (
    <form
      action={submit}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => submit(data));
      }}
      className={className}
    >
      {children}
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

export function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <input readOnly value={text} aria-label="Link" className="input min-w-0 flex-1" onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="btn-plain" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}>
        {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** A button that opens a dialog naming the consequence before anything happens. */
export function ConfirmForm({ action, trigger, title, body, confirm, danger, children, small }: { action: Action; trigger: string; title: string; body: string; confirm: string; danger?: boolean; small?: boolean; children?: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [state, submit] = useActionState(async (prev: ActionState, fd: FormData) => {
    const next = await action(prev, fd);
    if (next?.ok) ref.current?.close();
    return next;
  }, null);
  const look = danger ? "btn-danger" : "btn-plain";
  return (
    <>
      <button type="button" className={`${look} ${small ? "btn-sm" : ""}`} onClick={() => ref.current?.showModal()}>{trigger}</button>
      <dialog ref={ref} aria-labelledby={titleId} className="m-auto w-full max-w-md rounded-lg p-6 text-left whitespace-normal text-ink shadow-xl backdrop:bg-ink/40">
        <form action={submit} className="space-y-4">
          <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
          <p className="text-soft">{body}</p>
          {children}
          {state?.error && <Notice state={state} />}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-plain" onClick={() => ref.current?.close()}>Keep as is</button>
            <Submit className={danger ? "btn bg-bad text-white hover:brightness-92" : "btn-primary"}>{confirm}</Submit>
          </div>
        </form>
      </dialog>
    </>
  );
}
