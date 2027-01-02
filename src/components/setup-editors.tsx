"use client";

import { useRef, useState, useTransition } from "react";
import { X } from "lucide-react";
import { saveBillingSetup, saveChecklistSetup } from "@/app/(workspace)/actions";
import type { ActionState } from "@/lib/action";
import { parsePercent } from "@/lib/billing/math";
import type { BillingSettings, JobsSettings } from "@/lib/modules/registry";
import { Field, Notice, TextArea } from "./form";
import { Section } from "./section";

type List = { id: number; key?: string; name: string; items: string };

export function ChecklistEditor({ version, initial, disabled }: { version: number; initial: JobsSettings["checklists"]; disabled: boolean }) {
  const ids = useRef(1000);
  const fresh = () => initial.map((c, id): List => ({ id, key: c.key, name: c.name, items: c.items.join("\n") }));
  const [lists, setLists] = useState(fresh);
  const [shown, setShown] = useState(version);
  if (shown !== version) { // A save went live: start again from what the server kept.
    setShown(version);
    setLists(fresh());
  }
  const [state, setState] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const change = (next: List[]) => { setState(null); setLists(next); };
  return (
    <form onSubmit={(e) => { e.preventDefault(); start(async () => setState(await saveChecklistSetup(version, lists.map(({ key, name, items }) => ({ key, name, items: items.split("\n") }))))); }}>
      <fieldset disabled={disabled || pending}>
        <Section title="Job checklists" hint="Steps the crew ticks off on site. Choose a checklist when you create a job. Changing one here doesn't change jobs that already use it.">
          <ul className="space-y-6">
            {lists.map((l) => (
              <li key={l.id} className="max-w-xl space-y-3 border-b border-line pb-6">
                <div className="flex items-end gap-2">
                  <div className="flex-1"><Field label="Name" name={`name-${l.id}`} maxLength={60} value={l.name} autoFocus={l.id >= 1000} onChange={(e) => change(lists.map((x) => (x.id === l.id ? { ...x, name: e.target.value } : x)))} /></div>
                  <button type="button" className="icon-btn mb-0.5" aria-label={`Remove ${l.name || "checklist"}`} onClick={() => change(lists.filter((x) => x.id !== l.id))}><X size={16} aria-hidden /></button>
                </div>
                <TextArea label="Steps, one per line" name={`items-${l.id}`} rows={Math.min(12, Math.max(4, l.items.split("\n").length + 1))} value={l.items} onChange={(e) => change(lists.map((x) => (x.id === l.id ? { ...x, items: e.target.value } : x)))} />
              </li>
            ))}
          </ul>
          {!lists.length && <p className="text-soft">No checklists yet.</p>}
          {lists.length < 50 && <button type="button" className="btn-plain btn-sm mt-4" onClick={() => change([...lists, { id: ids.current++, name: "", items: "" }])}>Add a checklist</button>}
        </Section>
        <div className="space-y-4 border-t border-line pt-6"><Notice state={state} /><button type="submit" className="btn-primary" aria-busy={pending}>Save</button></div>
      </fieldset>
    </form>
  );
}

type TaxRow = { id: number; key?: string; name: string; rate: string };

export function BillingEditor({ version, initial, disabled }: { version: number; initial: BillingSettings; disabled: boolean }) {
  const ids = useRef(1000);
  const fresh = () => ({
    ...initial, estimateDays: String(initial.estimateDays), invoiceDays: String(initial.invoiceDays), taxes: initial.taxRates.map((t, id): TaxRow => ({ id, key: t.key, name: t.name, rate: String(t.rate / 1000) })),
    usual: initial.defaultTax === null ? null : initial.taxRates.findIndex((t) => t.key === initial.defaultTax),
  });
  const [v, setV] = useState(fresh); // `usual` is the row's id here.
  const [shown, setShown] = useState(version);
  if (shown !== version) {
    setShown(version);
    setV(fresh());
  }
  const [state, setState] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const set = (next: Partial<typeof v>) => { setState(null); setV((o) => ({ ...o, ...next })); };
  const tax = (id: number, next: Partial<TaxRow>) => set({ taxes: v.taxes.map((t) => (t.id === id ? { ...t, ...next } : t)) });
  const words = (name: "letterhead" | "estimateTerms" | "invoiceTerms" | "paymentInstructions") => ({ name, value: v[name], onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => set({ [name]: e.target.value }) });
  const save = () => {
    const kept = v.taxes.filter((t) => t.name.trim() || t.rate.trim());
    const usual = kept.findIndex((t) => t.id === v.usual);
    start(async () => setState(await saveBillingSetup(version, {
      taxRates: kept.map((t) => ({ key: t.key, name: t.name, rate: parsePercent(t.rate) ?? NaN })), usualTax: usual < 0 ? null : usual, estimateDays: v.estimateDays.trim() ? Number(v.estimateDays) : NaN, invoiceDays: v.invoiceDays.trim() ? Number(v.invoiceDays) : NaN,
      letterhead: v.letterhead, estimateTerms: v.estimateTerms, invoiceTerms: v.invoiceTerms, paymentInstructions: v.paymentInstructions,
    })));
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }}>
      <fieldset disabled={disabled || pending}>
        <Section title="Taxes" hint="Ask your accountant which rates apply. The usual one is chosen for you on new estimates and invoices.">
          <ul className="max-w-xl space-y-2">
            {v.taxes.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2">
                <input className="input min-w-36 flex-1" aria-label="Tax name" placeholder="Sales tax" maxLength={60} value={t.name} autoFocus={t.id >= 1000} onChange={(e) => tax(t.id, { name: e.target.value })} />
                <input className="input w-24 text-right" aria-label={`Rate for ${t.name || "tax"}, in percent`} inputMode="decimal" placeholder="8.875" value={t.rate} onChange={(e) => tax(t.id, { rate: e.target.value })} /><span aria-hidden>%</span>
                <label className="flex items-center gap-1.5 text-sm"><input type="radio" name="usual" checked={v.usual === t.id} onChange={() => set({ usual: t.id })} className="size-4 accent-(--brand-ink)" />Usual</label>
                <button type="button" className="icon-btn" aria-label={`Remove ${t.name || "tax"}`} onClick={() => set({ taxes: v.taxes.filter((x) => x.id !== t.id), usual: v.usual === t.id ? null : v.usual })}><X size={16} aria-hidden /></button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-5">
            <button type="button" className="link cursor-pointer text-sm" onClick={() => set({ taxes: [...v.taxes, { id: ids.current++, name: "", rate: "" }] })}>Add a tax</button>
            {v.usual !== null && <button type="button" className="link cursor-pointer text-sm" onClick={() => set({ usual: null })}>No usual tax</button>}
          </div>
        </Section>
        <Section title="On every document" hint="Your logo, name, phone and email come from Business settings.">
          <div className="max-w-xl"><TextArea label="Address and license details" rows={3} maxLength={400} hint="Shown under your name on estimates, invoices and work orders." {...words("letterhead")} /></div>
        </Section>
        <Section title="Estimates">
          <div className="max-w-xl space-y-5">
            <div className="max-w-44"><Field label="Valid for, in days" name="estimateDays" inputMode="numeric" value={v.estimateDays} onChange={(e) => set({ estimateDays: e.target.value })} /></div>
            <TextArea label="Usual terms" rows={4} maxLength={10000} hint="Filled in on new estimates. Customers agree to them when they approve." {...words("estimateTerms")} />
          </div>
        </Section>
        <Section title="Invoices">
          <div className="max-w-xl space-y-5">
            <div className="max-w-44"><Field label="Due in, in days" name="invoiceDays" inputMode="numeric" value={v.invoiceDays} onChange={(e) => set({ invoiceDays: e.target.value })} /></div>
            <TextArea label="Usual terms" rows={4} maxLength={10000} {...words("invoiceTerms")} />
            <TextArea label="How to pay" rows={3} maxLength={1000} placeholder="Make checks out to..." hint="Shown to customers on unpaid invoices." {...words("paymentInstructions")} />
          </div>
        </Section>
        <div className="space-y-4 border-t border-line pt-6"><Notice state={state} /><button type="submit" className="btn-primary" aria-busy={pending}>Save</button></div>
      </fieldset>
    </form>
  );
}
