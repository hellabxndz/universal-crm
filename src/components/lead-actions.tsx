"use client";

import { startTransition, useActionState, useId, useOptimistic, useRef, useState, useTransition } from "react";
import { moveTo, win } from "@/app/(workspace)/leads/actions";
import type { ActionState } from "@/lib/action";
import type { Option } from "@/lib/modules/registry";
import { MatchList } from "./match-list";
import { Notice } from "./form";

export function StagePicker({ id, stage, stages, disabled }: { id: string; stage: string; stages: Option[]; disabled: boolean }) {
  const [shown, setShown] = useOptimistic(stage);
  const [error, setError] = useState<string>();
  const [, start] = useTransition();
  const at = stages.findIndex((s) => s.key === shown);
  return (
    <div>
      <ol className="flex flex-wrap gap-1.5" aria-label="Stage">
        {stages.map((s, i) => (
          <li key={s.key} className="max-sm:w-full sm:flex-1">
            <button type="button" disabled={disabled} aria-current={i === at ? "step" : undefined}
              onClick={() => start(async () => { setShown(s.key); setError((await moveTo(id, s.key))?.error); })}
              className={`h-9 w-full cursor-pointer rounded px-3 text-sm font-semibold whitespace-nowrap disabled:cursor-default ${i === at ? "bg-brand text-on-brand" : i < at ? "bg-brand/15 text-brand-ink" : "bg-wash text-soft enabled:hover:bg-line"}`}>{s.name}</button>
          </li>
        ))}
      </ol>
      {error && <p role="alert" className="mt-2 text-bad">{error}</p>}
    </div>
  );
}

/** Winning makes or links a customer record. If someone similar exists, the person chooses first. */
export function WinButton({ id, name, linked }: { id: string; name: string; linked: string | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [state, submit, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    const next = await win(id, prev, fd);
    if (next?.ok && !next.matches) ref.current?.close();
    return next;
  }, null);
  const send = (values: Record<string, string> = {}) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(values)) fd.set(k, v);
    startTransition(() => submit(fd));
  };
  const matches = state?.matches;
  return (
    <>
      <button type="button" className="btn-primary" onClick={() => ref.current?.showModal()}>Mark as won</button>
      <dialog ref={ref} aria-labelledby={title} className="m-auto w-full max-w-md space-y-4 rounded-lg p-6 text-ink shadow-xl backdrop:bg-ink/40 [&:not([open])]:hidden">
        <h2 id={title} className="text-lg font-semibold">{matches ? "Is this an existing customer?" : `Won ${name}?`}</h2>
        {matches ? (
          <>
            <p className="text-soft">Choose their record so their history stays in one place.</p>
            <MatchList matches={matches}>{(m) => <button type="button" className="btn-plain btn-sm" disabled={pending} onClick={() => send({ customerId: m.id })}>This is them</button>}</MatchList>
          </>
        ) : <p className="text-soft">{linked ? `It's added to ${linked}'s record.` : "A customer record is made from this lead's details."}</p>}
        {state?.error && <Notice state={state} />}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-plain" onClick={() => ref.current?.close()}>Not yet</button>
          <button type="button" className={matches ? "btn-plain" : "btn-primary"} disabled={pending} aria-busy={pending} onClick={() => send(matches ? { createNew: "1" } : {})}>{matches ? "No, make a new customer" : "Mark as won"}</button>
        </div>
      </dialog>
    </>
  );
}
