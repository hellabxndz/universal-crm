"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import type { Action, ActionState } from "@/lib/action";
import { searchCustomers } from "@/app/(workspace)/customers/actions";
import { Field, Notice, Select } from "./form";
import { MatchList } from "./match-list";

type Values = { kind: string; name: string; email: string | null; phone: string | null; tags: string[] };

/** Keeps what was typed, and asks before adding someone who looks like an existing customer. */
export function CustomerForm({ action, values, tags, save, cancelHref }: { action: Action; values?: Values; tags: string[]; save: string; cancelHref: string }) {
  const [state, submit, pending] = useActionState(action, null as ActionState);
  const form = useRef<HTMLFormElement>(null);
  const list = useId();
  const send = (extra?: [string, string]) => {
    const fd = new FormData(form.current!);
    if (extra) fd.set(...extra);
    startTransition(() => submit(fd));
  };
  return (
    <form ref={form} className="max-w-md space-y-5" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <Select label="Type" name="kind" defaultValue={values?.kind ?? "person"} options={[["person", "Person"], ["business", "Business"]]} />
      <Field label="Name" name="name" defaultValue={values?.name} required maxLength={160} autoComplete="off" />
      <Field label="Phone" name="phone" type="tel" defaultValue={values?.phone ?? ""} maxLength={40} autoComplete="off" />
      <Field label="Email" name="email" type="email" defaultValue={values?.email ?? ""} autoComplete="off" />
      <Field label="Tags" name="tags" defaultValue={values?.tags.join(", ")} hint={`Separate tags with commas.${tags.length ? ` In use: ${tags.slice(0, 8).join(", ")}.` : ""}`} autoComplete="off" list={list} />
      {state?.matches?.length ? (
        <div role="alert" className="rounded-md bg-warn-wash p-4">
          <p className="font-semibold text-warn">This may already be a customer</p>
          <MatchList matches={state.matches} />
          <button type="button" className="btn-plain mt-2" disabled={pending} onClick={() => send(["notADuplicate", "1"])}>Add as a new customer anyway</button>
        </div>
      ) : <Notice state={state} />}
      <div className="flex items-center gap-5">
        <button type="submit" className="btn-primary" disabled={pending} aria-busy={pending}>{save}</button>
        <Link href={cancelHref} className="link">Cancel</Link>
      </div>
    </form>
  );
}

type Picked = { id: string; name: string };

/** Search and choose one customer. Sends the chosen id under `name`. */
export function CustomerPicker({ label, name, hint, initial }: { label: string; name: string; hint?: string; initial?: Picked | null }) {
  const [picked, setPicked] = useState<Picked | null>(initial ?? null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; rows: Awaited<ReturnType<typeof searchCustomers>> } | null>(null);
  const id = useId();
  const term = q.trim();
  useEffect(() => {
    if (term.length < 2) return;
    let current = true;
    const timer = setTimeout(() => void searchCustomers(term).then((rows) => current && setFound({ q: term, rows }), () => {}), 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [term]);
  return (
    <div>
      <input type="hidden" name={name} value={picked?.id ?? ""} />
      <label htmlFor={id} className="mb-1 block font-semibold">{label}</label>
      {picked ? (
        <div className="flex h-10 items-center justify-between gap-3 rounded-md border border-line bg-wash px-3">
          <span id={id} className="truncate">{picked.name}</span>
          <button type="button" className="link cursor-pointer text-sm" onClick={() => setPicked(null)}>Change</button>
        </div>
      ) : (
        <input id={id} type="search" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, phone or email" autoComplete="off" aria-describedby={hint ? `${id}-h` : undefined}
          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
      )}
      {!picked && term.length >= 2 && found && (
        <ul aria-label="Matching customers" aria-live="polite" className="mt-1 divide-y divide-line rounded-md border border-line">
          {found.rows.map((c) => (
            <li key={c.id}>
              <button type="button" className="w-full cursor-pointer px-3 py-2 text-left hover:bg-wash" onClick={() => { setPicked(c); setQ(""); setFound(null); }}>
                <span className="font-semibold">{c.name}</span> <span className="text-sm text-soft">{c.phone ?? c.email}</span>
              </button>
            </li>
          ))}
          {!found.rows.length && <li className="px-3 py-2 text-soft">No customer matches &quot;{found.q}&quot;.</li>}
        </ul>
      )}
      {hint && <p id={`${id}-h`} className="mt-1 text-sm text-soft">{hint}</p>}
    </div>
  );
}
