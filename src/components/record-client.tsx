"use client";

import { useId, useOptimistic, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ActionState } from "@/lib/action";
import type { FileTarget } from "@/lib/customers/files";
import type { NoteSubject } from "@/lib/customers/timeline";
import { beginUpload, completeUpload, logEntry } from "@/app/(workspace)/customers/actions";
import { Form, Select, Submit, TextArea } from "./form";

const KINDS = [["note", "Note"], ["call", "Phone call"], ["email", "Email"], ["text", "Text message"], ["visit", "Visit"]] as const;

export function LogForm({ subject, today }: { subject: NoteSubject; today: string }) {
  const [kind, setKind] = useState("note");
  const contact = kind === "call" || kind === "email" || kind === "text";
  const date = useId();
  return (
    <Form action={async (prev, fd) => { const r = await logEntry(subject, prev, fd); if (r?.ok) setKind("note"); return r; }} clearWhenSaved className="space-y-3">
      <TextArea label="What happened" hideLabel name="body" required maxLength={10000} placeholder={kind === "note" ? "Write a note for your team" : "What was said or done?"} />
      <div className="flex flex-wrap items-end gap-3 [&_label]:text-sm">
        <div className="w-40"><Select label="Type" name="kind" value={kind} onChange={(e) => setKind(e.target.value)} options={KINDS} /></div>
        {contact && <div className="w-44"><Select label="Who made contact" name="direction" defaultValue="out" options={[["out", "We did"], ["in", "They did"]]} /></div>}
        <div className="w-40"><label htmlFor={date} className="mb-1 block font-semibold">Date</label><input id={date} type="date" name="on" className="input" defaultValue={today} max={today} required /></div>
        <Submit>Save</Submit>
      </div>
    </Form>
  );
}

/** A tick that saves itself. */
export function DoneCheck({ action, done, title, disabled }: { action: (done: boolean) => Promise<ActionState>; done: boolean; title: string; disabled?: boolean }) {
  const [shown, setShown] = useOptimistic(done);
  const [error, setError] = useState<string>();
  const [, start] = useTransition();
  return (
    <>
      <input type="checkbox" className="mt-1 size-4 shrink-0 accent-(--brand-ink)" checked={shown} disabled={disabled} aria-label={`Done: ${title}`}
        onChange={(e) => { const next = e.target.checked; start(async () => { setShown(next); setError((await action(next))?.error); }); }} />
      {error && <span role="alert" className="text-sm text-bad">{error}</span>}
    </>
  );
}

/** Sends each file straight to storage, then asks the server to check what arrived. */
export function FileUpload({ to, label = "Add files", accept }: { to: FileTarget; label?: string; accept?: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  async function send(files: File[]) {
    setErrors([]);
    const failed: string[] = [];
    for (const [i, f] of files.entries()) {
      setBusy(files.length > 1 ? `Uploading ${i + 1} of ${files.length}: ${f.name}` : `Uploading ${f.name}`);
      let r: ActionState | { error: string };
      try {
        const start = await beginUpload(to, { name: f.name, size: f.size });
        if ("error" in start) r = start;
        else {
          const put = await fetch(start.url, { method: "PUT", body: f });
          r = put.ok ? await completeUpload(start.id) : { error: "Storage refused the file. Try again." };
        }
      } catch {
        r = { error: "The connection was lost. Try again." };
      }
      if (r?.error) failed.push(`${f.name}: ${r.error}`);
    }
    setErrors(failed);
    setBusy(null);
    if (input.current) input.current.value = "";
    router.refresh();
  }
  return (
    <div>
      <label className={`btn-plain btn-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-ink ${busy ? "pointer-events-none opacity-55" : ""}`}>
        {label}
        <input ref={input} type="file" multiple accept={accept} disabled={!!busy} className="sr-only" onChange={(e) => void send([...(e.target.files ?? [])])} />
      </label>
      <p role="status" className="mt-1 text-sm break-words text-soft">{busy}</p>
      {errors.map((e) => <p key={e} role="alert" className="mt-1 text-sm break-words text-bad">{e}</p>)}
    </div>
  );
}
