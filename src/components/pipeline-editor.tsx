"use client";

import { useRef, useState, useTransition } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { savePipelineSetup } from "@/app/(workspace)/actions";
import type { ActionState } from "@/lib/action";
import type { PipelineInput } from "@/lib/modules/config";
import { Notice } from "./form";

type Row = { id: number; key?: string; name: string };
const LISTS = [
  ["stages", "Stages", "stage", "The steps an open lead goes through, in order. New leads start in the first one. Won and lost are always there.", 12],
  ["sources", "Lead sources", "source", "Where leads come from. Removing one keeps it on the leads that already use it.", 30],
  ["lostReasons", "Lost reasons", "reason", "Why leads don't work out. Removing one keeps it on the leads that already use it.", 30],
] as const;
type ListKey = (typeof LISTS)[number][0];

export function PipelineEditor({ version, initial, disabled }: { version: number; initial: PipelineInput; disabled: boolean }) {
  const ids = useRef(1000);
  const fresh = () => Object.fromEntries(LISTS.map(([k], n) => [k, initial[k].map((o, i) => ({ ...o, id: n * 100 + i }))])) as Record<ListKey, Row[]>;
  const [lists, setLists] = useState(fresh);
  const [shown, setShown] = useState(version);
  if (shown !== version) { // A save went live: start again from what the server kept, with the new options' keys.
    setShown(version);
    setLists(fresh());
  }
  const [state, setState] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const change = (k: ListKey, fn: (rows: Row[]) => Row[]) => { setState(null); setLists((l) => ({ ...l, [k]: fn(l[k]) })); };
  const swap = (rows: Row[], i: number, j: number) => rows.map((r, n) => (n === i ? rows[j]! : n === j ? rows[i]! : r));
  const clean = (k: ListKey) => lists[k].map(({ key, name }) => ({ key, name }));
  return (
    <form onSubmit={(e) => { e.preventDefault(); start(async () => setState(await savePipelineSetup(version, { stages: clean("stages"), sources: clean("sources"), lostReasons: clean("lostReasons") }))); }}>
      <fieldset disabled={disabled || pending}>
        {LISTS.map(([k, title, one, hint, max]) => (
          <section key={k} className="grid gap-x-10 gap-y-4 border-t border-line py-8 first:border-t-0 first:pt-2 md:grid-cols-[14rem_1fr]">
            <div><h2 className="font-semibold">{title}</h2><p className="mt-1 text-sm text-soft">{hint}</p></div>
            <div className="max-w-md">
              <ol className="space-y-2">
                {lists[k].map((r, i) => (
                  <li key={r.id} className="flex items-center gap-1">
                    <input className="input" value={r.name} maxLength={60} aria-label={`${one} ${i + 1}`} autoFocus={r.id >= 1000} onChange={(e) => { const name = e.target.value; change(k, (rows) => rows.map((x) => (x.id === r.id ? { ...x, name } : x))); }} />
                    <button type="button" className="icon-btn" disabled={i === 0} aria-label={`Move ${r.name || one} up`} onClick={() => change(k, (rows) => swap(rows, i, i - 1))}><ArrowUp size={16} aria-hidden /></button>
                    <button type="button" className="icon-btn" disabled={i === lists[k].length - 1} aria-label={`Move ${r.name || one} down`} onClick={() => change(k, (rows) => swap(rows, i, i + 1))}><ArrowDown size={16} aria-hidden /></button>
                    <button type="button" className="icon-btn" disabled={lists[k].length === 1} aria-label={`Remove ${r.name || one}`} onClick={() => change(k, (rows) => rows.filter((x) => x.id !== r.id))}><X size={16} aria-hidden /></button>
                  </li>
                ))}
              </ol>
              {lists[k].length < max && <button type="button" className="link mt-3 cursor-pointer text-sm disabled:opacity-55" onClick={() => change(k, (rows) => [...rows, { id: ids.current++, name: "" }])}>Add a {one}</button>}
            </div>
          </section>
        ))}
        <div className="space-y-4 border-t border-line pt-6"><Notice state={state} /><button type="submit" className="btn-primary" aria-busy={pending}>Save</button></div>
      </fieldset>
    </form>
  );
}
