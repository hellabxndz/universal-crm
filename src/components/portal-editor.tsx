"use client";

import { useRef, useState, useTransition } from "react";
import { X } from "lucide-react";
import { savePortalSetup } from "@/app/(workspace)/actions";
import type { ActionState } from "@/lib/action";
import { duration } from "@/lib/format";
import type { PortalSettings } from "@/lib/modules/registry";
import { Field, Notice, TextArea } from "./form";
import { Section } from "./section";

type Row = { id: number; key?: string; name: string; minutes: number };
const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480];
const whole = (v: string) => (v.trim() ? Number(v) : NaN);

export function PortalEditor({ version, initial, disabled, people, booking }: { version: number; initial: PortalSettings; disabled: boolean; people: string[]; booking: boolean }) {
  const ids = useRef(1000);
  const fresh = () => ({ welcome: initial.welcome, noticeHours: String(initial.noticeHours), daysAhead: String(initial.daysAhead), types: initial.visitTypes.map((t, id): Row => ({ id, ...t })) });
  const [v, setV] = useState(fresh);
  const [shown, setShown] = useState(version);
  if (shown !== version) { // A save went live: start again from what the server kept.
    setShown(version);
    setV(fresh());
  }
  const [state, setState] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const set = (next: Partial<typeof v>) => { setState(null); setV((o) => ({ ...o, ...next })); };
  const type = (id: number, next: Partial<Row>) => set({ types: v.types.map((t) => (t.id === id ? { ...t, ...next } : t)) });
  return (
    <form onSubmit={(e) => { e.preventDefault(); start(async () => setState(await savePortalSetup(version, { welcome: v.welcome, noticeHours: whole(v.noticeHours), daysAhead: whole(v.daysAhead), visitTypes: v.types.map(({ key, name, minutes }) => ({ key, name, minutes })) }))); }}>
      <fieldset disabled={disabled || pending}>
        <Section title="Welcome">
          <div className="max-w-xl"><TextArea label="Message on their first page" name="welcome" maxLength={1000} value={v.welcome} onChange={(e) => set({ welcome: e.target.value })} hint="Leave it blank for none." /></div>
        </Section>
        {booking && (
          <Section title="Online booking" hint="Customers choose a free time and it goes straight on the calendar. Without any kinds of visit, they can only send a request.">
            <ul className="max-w-xl space-y-2">
              {v.types.map((t) => (
                <li key={t.id} className="flex items-center gap-2">
                  <input className="input min-w-0 flex-1" aria-label="Kind of visit" placeholder="Estimate visit" maxLength={80} value={t.name} autoFocus={t.id >= 1000} onChange={(e) => type(t.id, { name: e.target.value })} />
                  <select className="input w-32" aria-label={`How long ${t.name || "it"} takes`} value={t.minutes} onChange={(e) => type(t.id, { minutes: Number(e.target.value) })}>{[...new Set([...LENGTHS, t.minutes])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{duration(n)}</option>)}</select>
                  <button type="button" className="icon-btn" aria-label={`Remove ${t.name || "visit"}`} onClick={() => set({ types: v.types.filter((x) => x.id !== t.id) })}><X size={16} aria-hidden /></button>
                </li>
              ))}
            </ul>
            {v.types.length < 20 && <button type="button" className="btn-plain btn-sm mt-3" onClick={() => set({ types: [...v.types, { id: ids.current++, name: "", minutes: 60 }] })}>Add a kind of visit</button>}
            <div className="mt-6 grid max-w-xl gap-5 sm:grid-cols-2">
              <Field label="Least notice, in hours" name="noticeHours" inputMode="numeric" value={v.noticeHours} onChange={(e) => set({ noticeHours: e.target.value })} hint="Also how late they can cancel." />
              <Field label="How far ahead, in days" name="daysAhead" inputMode="numeric" value={v.daysAhead} onChange={(e) => set({ daysAhead: e.target.value })} />
            </div>
            <p className={`mt-5 max-w-prose text-sm ${v.types.length && !people.length ? "text-warn" : "text-soft"}`}>{people.length ? `Customers can book: ${people.join(", ")}.` : "Nobody can be booked yet, so customers see no free times."} To change who, open a person under Team, set their usual week and tick &quot;Customers can book them online&quot;.</p>
          </Section>
        )}
        <div className="space-y-4 border-t border-line pt-6"><Notice state={state} /><button type="submit" className="btn-primary" aria-busy={pending}>Save</button></div>
      </fieldset>
    </form>
  );
}
