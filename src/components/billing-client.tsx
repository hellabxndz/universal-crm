"use client";

import Link from "next/link";
import { useId, useRef, useState, useTransition } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import type { Action, ActionState } from "@/lib/action";
import { lineAmount, parseMoney, parsePercent, percentText, share, splitEvenly, totals, type Share } from "@/lib/billing/math";
import { exact, moneyInput, plusDays } from "@/lib/format";
import { Field, Form, Notice, Submit, TextArea } from "./form";

type LineValues = { catalogItemId: string | null; name: string; description: string | null; unit: string | null; quantity: string; price: string; taxable: boolean };
type Row = LineValues & { id: number };
type ShareValues = { kind: "none" | "percent" | "amount"; value: string };
type Payment = { label: string; dueOn: string; amount: string };
export type EditorValues = { title: string; recipient: string; notes: string; terms: string; lines: LineValues[]; discount: ShareValues; tax: string; validUntil?: string; deposit?: ShareValues; schedule?: Payment[] };
type Item = { id: string; name: string; description: string | null; unit: string | null; priceCents: number; taxable: boolean };
export type Tax = { key: string; name: string; rate: number };

const toShare = ({ kind, value }: ShareValues): Share => {
  const v = kind === "percent" ? parsePercent(value) : kind === "amount" ? parseMoney(value) : null;
  return kind === "none" || !v ? null : { kind, value: v };
};
const blank = (): LineValues => ({ catalogItemId: null, name: "", description: null, unit: null, quantity: "1", price: "", taxable: true });
const monthsOn = (d: string, n: number) => {
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(day, last))).toISOString().slice(0, 10);
};

/** One editor for estimates and invoices. Totals use the same arithmetic as the server, which works them out again. */
export function DocumentEditor({ initial, save, label, catalog, taxes, currency, cancelHref, note }: { initial: EditorValues; save: (input: never) => Promise<ActionState>; label: string; catalog: Item[]; taxes: Tax[]; currency: string; cancelHref: string; note?: string }) {
  const ids = useRef(initial.lines.length + 1);
  const uid = useId();
  const [v, setV] = useState(() => ({ ...initial, lines: (initial.lines.length ? initial.lines : [blank()]).map((l, id): Row => ({ ...l, id })) }));
  const [state, setState] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const [parts, setParts] = useState({ n: 3, every: "month" });
  const set = (next: Partial<typeof v>) => { setState(null); setV((o) => ({ ...o, ...next })); };
  const line = (id: number, next: Partial<LineValues>) => set({ lines: v.lines.map((l) => (l.id === id ? { ...l, ...next } : l)) });
  const move = (i: number, by: number) => { const lines = [...v.lines]; [lines[i], lines[i + by]] = [lines[i + by]!, lines[i]!]; set({ lines }); };
  /** Typing a service's exact name, or choosing it from the suggestions, fills in its price and description. */
  const named = (id: number, name: string) => {
    const item = catalog.find((c) => c.name === name);
    line(id, item ? { name, catalogItemId: item.id, description: item.description, unit: item.unit, price: moneyInput(item.priceCents), taxable: item.taxable } : { name, catalogItemId: null });
  };
  const cash = (c: number) => exact(c, currency);
  const priced = v.lines.map((l) => ({ quantity: Number(l.quantity) || 0, unitPriceCents: parseMoney(l.price) ?? 0, taxable: l.taxable }));
  const tax = taxes.find((t) => t.key === v.tax);
  const sum = totals(priced, toShare(v.discount), tax?.rate ?? 0);
  const deposit = v.deposit ? share(toShare(v.deposit), sum.totalCents) : 0;
  const plan = v.schedule;
  const early = plan?.slice(0, -1).reduce((n, p) => n + (parseMoney(p.amount) ?? 0), 0) ?? 0;
  const pay = (i: number, next: Partial<Payment>) => set({ schedule: plan!.map((p, n) => (n === i ? { ...p, ...next } : p)) });
  const split = () => {
    const first = plan![0]!.dueOn;
    set({ schedule: splitEvenly(sum.totalCents, parts.n).map((c, i) => ({ label: `Payment ${i + 1} of ${parts.n}`, dueOn: parts.every === "month" ? monthsOn(first, i) : plusDays(first, i * (parts.every === "week" ? 7 : 14)), amount: moneyInput(c) })) });
  };
  const submit = () => start(async () => setState(await save({ ...v, lines: v.lines.map((l) => ({ catalogItemId: l.catalogItemId, name: l.name, description: l.description, unit: l.unit, quantity: l.quantity, price: l.price, taxable: l.taxable })) } as never)));
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-8">
      {note && <p className="rounded-md bg-warn-wash px-4 py-3 text-warn">{note}</p>}
      <div className="grid gap-5 md:grid-cols-2">
        <div className="space-y-5">
          <Field label="Title" name="title" required maxLength={160} value={v.title} onChange={(e) => set({ title: e.target.value })} placeholder="Kitchen repaint" />
          {v.validUntil !== undefined && <div className="max-w-44"><Field label="Valid until" name="validUntil" type="date" required value={v.validUntil} onChange={(e) => set({ validUntil: e.target.value })} /></div>}
        </div>
        <TextArea label="Made out to" name="recipient" required maxLength={600} rows={4} value={v.recipient} onChange={(e) => set({ recipient: e.target.value })} />
      </div>

      <section aria-label="Lines">
        <h2 className="mb-2 font-semibold">Services and products</h2>
        <datalist id={`${uid}-items`}>{catalog.map((c) => <option key={c.id} value={c.name}>{`${cash(c.priceCents)}${c.unit ? ` per ${c.unit}` : ""}`}</option>)}</datalist>
        <ol className="border-t border-line">
          {v.lines.map((l, i) => (
            <li key={l.id} className="grid grid-cols-2 gap-x-3 gap-y-2 border-b border-line py-4 md:grid-cols-[1fr_5.5rem_5.5rem_7.5rem_6.5rem]">
              <label className="col-span-2 text-sm text-soft md:col-span-1">Name<input className="input mt-0.5 text-ink" list={`${uid}-items`} required maxLength={160} value={l.name} autoComplete="off" autoFocus={i > 0 && l.id > initial.lines.length && !l.name} onChange={(e) => named(l.id, e.target.value)} /></label>
              <label className="text-sm text-soft">Quantity<input className="input mt-0.5 text-right text-ink" inputMode="decimal" required value={l.quantity} onChange={(e) => line(l.id, { quantity: e.target.value })} /></label>
              <label className="text-sm text-soft">Unit<input className="input mt-0.5 text-ink" maxLength={20} placeholder="hour" value={l.unit ?? ""} onChange={(e) => line(l.id, { unit: e.target.value })} /></label>
              <label className="text-sm text-soft">Price each<input className="input mt-0.5 text-right text-ink" inputMode="decimal" required value={l.price} onChange={(e) => line(l.id, { price: e.target.value })} /></label>
              <div className="text-right text-sm text-soft">Amount<p className="mt-0.5 flex h-10 items-center justify-end text-[15px] font-semibold text-ink tabular-nums">{cash(lineAmount(priced[i]!))}</p></div>
              <label className="col-span-2 text-sm text-soft md:col-span-3"><span className="sr-only">Description of line {i + 1}</span><textarea rows={1} className="input min-h-10 text-ink" maxLength={2000} placeholder="Description" value={l.description ?? ""} onChange={(e) => line(l.id, { description: e.target.value })} /></label>
              <div className="col-span-2 flex items-center justify-between">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-(--brand-ink)" checked={l.taxable} onChange={(e) => line(l.id, { taxable: e.target.checked })} />Taxed</label>
                <span className="flex">
                  <button type="button" className="icon-btn" disabled={i === 0} aria-label={`Move line ${i + 1} up`} onClick={() => move(i, -1)}><ArrowUp size={16} aria-hidden /></button>
                  <button type="button" className="icon-btn" disabled={i === v.lines.length - 1} aria-label={`Move line ${i + 1} down`} onClick={() => move(i, 1)}><ArrowDown size={16} aria-hidden /></button>
                  <button type="button" className="icon-btn" disabled={v.lines.length === 1} aria-label={`Remove line ${i + 1}`} onClick={() => set({ lines: v.lines.filter((x) => x.id !== l.id) })}><X size={16} aria-hidden /></button>
                </span>
              </div>
            </li>
          ))}
        </ol>
        {v.lines.length < 200 && <button type="button" className="btn-plain btn-sm mt-3" onClick={() => set({ lines: [...v.lines, { ...blank(), id: ++ids.current }] })}>Add a line</button>}
      </section>

      <div className="grid gap-8 md:grid-cols-2">
        <div className="space-y-5">
          <ShareFields what="Discount" value={v.discount} onChange={(discount) => set({ discount })} />
          <div>
            <label htmlFor={`${uid}-tax`} className="mb-1 block font-semibold">Tax</label>
            <select id={`${uid}-tax`} className="input" value={v.tax} onChange={(e) => set({ tax: e.target.value })}><option value="">No tax</option>{taxes.map((t) => <option key={t.key} value={t.key}>{t.name} ({percentText(t.rate)})</option>)}</select>
            {!taxes.length && <p className="mt-1 text-sm text-soft">Owners and administrators add tax rates in Settings.</p>}
          </div>
          {v.deposit && <ShareFields what="Deposit" value={v.deposit} onChange={(d) => set({ deposit: d })} />}
        </div>
        <dl aria-live="polite" className="h-fit space-y-1.5 rounded-lg bg-wash p-5 tabular-nums [&>div]:flex [&>div]:justify-between">
          <div><dt className="text-soft">Subtotal</dt><dd>{cash(sum.subtotalCents)}</dd></div>
          {sum.discountCents > 0 && <div><dt className="text-soft">Discount</dt><dd>-{cash(sum.discountCents)}</dd></div>}
          {tax && <div><dt className="text-soft">{tax.name}</dt><dd>{cash(sum.taxCents)}</dd></div>}
          <div className="border-t border-line pt-2 text-lg font-semibold"><dt>Total</dt><dd>{cash(sum.totalCents)}</dd></div>
          {deposit > 0 && <div><dt className="text-soft">Deposit to start</dt><dd>{cash(deposit)}</dd></div>}
        </dl>
      </div>

      {plan && (
        <section aria-label="When it's due">
          <h2 className="mb-2 font-semibold">When it&apos;s due</h2>
          <ol className="space-y-2">
            {plan.map((p, i) => {
              const last = i === plan.length - 1;
              return (
                <li key={i} className="grid grid-cols-2 items-end gap-2 max-sm:border-b max-sm:border-line max-sm:pb-3 sm:grid-cols-[1fr_10rem_8rem_2.25rem]">
                  <label className="text-sm text-soft max-sm:col-span-2">Name<input className="input mt-0.5 text-ink" required maxLength={80} value={p.label} onChange={(e) => pay(i, { label: e.target.value })} /></label>
                  <label className="text-sm text-soft">Due<input type="date" className="input mt-0.5 text-ink" required value={p.dueOn} onChange={(e) => pay(i, { dueOn: e.target.value })} /></label>
                  <label className="text-sm text-soft">{last && plan.length > 1 ? "The rest" : "Amount"}<input className="input mt-0.5 text-right text-ink" inputMode="decimal" required readOnly={last} value={last ? cash(Math.max(0, sum.totalCents - early)) : p.amount} onChange={(e) => pay(i, { amount: e.target.value })} /></label>
                  {plan.length > 1 && <button type="button" className="icon-btn" aria-label={`Remove ${p.label}`} onClick={() => set({ schedule: plan.filter((_, n) => n !== i) })}><X size={16} aria-hidden /></button>}
                </li>
              );
            })}
          </ol>
          {early > sum.totalCents && <p role="alert" className="mt-2 text-sm text-bad">The payments add up to more than the total.</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <button type="button" className="btn-plain btn-sm" onClick={() => set({ schedule: [...plan.slice(0, -1), { ...plan.at(-1)!, amount: plan.length === 1 ? "" : plan.at(-1)!.amount, label: plan.length === 1 ? "Deposit" : plan.at(-1)!.label }, { label: "Balance", dueOn: plan.at(-1)!.dueOn, amount: "" }] })}>Add a payment</button>
            <span className="ml-2">or split into</span>
            <input type="number" min={2} max={60} aria-label="Number of payments" value={parts.n} onChange={(e) => setParts({ ...parts, n: Math.trunc(Number(e.target.value)) })} className="input h-8 w-16" />
            <span>equal payments, every</span>
            <select aria-label="How often" value={parts.every} onChange={(e) => setParts({ ...parts, every: e.target.value })} className="input h-8 w-auto"><option value="week">week</option><option value="fortnight">two weeks</option><option value="month">month</option></select>
            <button type="button" className="btn-plain btn-sm" disabled={!(parts.n >= 2 && parts.n <= 60) || sum.totalCents < parts.n} onClick={split}>Split</button>
          </div>
        </section>
      )}

      <div className="grid gap-5 md:grid-cols-2">
        <TextArea label="Message to the customer" name="notes" maxLength={5000} rows={4} value={v.notes} onChange={(e) => set({ notes: e.target.value })} />
        <TextArea label="Terms" name="terms" maxLength={10000} rows={4} value={v.terms} onChange={(e) => set({ terms: e.target.value })} />
      </div>
      <Notice state={state} />
      <div className="flex items-center gap-5"><button type="submit" className="btn-primary" disabled={pending} aria-busy={pending}>{label}</button><Link href={cancelHref} className="link">Cancel</Link></div>
    </form>
  );
}

function ShareFields({ what, value: s, onChange }: { what: string; value: ShareValues; onChange: (s: ShareValues) => void }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-semibold">{what}</label>
      <div className="flex gap-2">
        <select id={id} className="input" value={s.kind} onChange={(e) => onChange({ kind: e.target.value as ShareValues["kind"], value: e.target.value === "none" ? "" : s.value })}><option value="none">None</option><option value="percent">Percentage</option><option value="amount">Fixed amount</option></select>
        {s.kind !== "none" && <input className="input w-28 text-right" inputMode="decimal" required aria-label={`${what} ${s.kind === "percent" ? "percentage" : "amount"}`} placeholder={s.kind === "percent" ? "10" : "100"} value={s.value} onChange={(e) => onChange({ ...s, value: e.target.value })} />}
      </div>
    </div>
  );
}

/** Emails the document's link, or hands it over to send another way. Stays open to show which one happened. */
export function SendDialog({ action, trigger, title, body, confirm, email, emailOn, primary, mustEmail, children }: { action: Action; trigger: string; title: string; body: string; confirm: string; email: string | null; emailOn: boolean; primary?: boolean; mustEmail?: boolean; children?: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [open, setOpen] = useState(0);
  return (
    <>
      <button type="button" className={primary ? "btn-primary" : "btn-plain"} onClick={() => { setOpen((n) => n + 1); ref.current?.showModal(); }}>{trigger}</button>
      <dialog ref={ref} aria-labelledby={id} className="m-auto w-full max-w-md rounded-lg p-6 text-ink shadow-xl backdrop:bg-ink/40">
        <h2 id={id} className="text-lg font-semibold">{title}</h2>
        <p className="mt-1 mb-4 text-soft">{body}</p>
        {open > 0 && (
          <Form key={open} action={action} className="space-y-4">
            {emailOn ? (
              <>
                <Field label="Email to" name="email" type="email" defaultValue={email ?? ""} required={mustEmail} hint={mustEmail ? undefined : "Leave blank to get a link you can send yourself."} />
                <TextArea label="Message" name="message" maxLength={2000} rows={3} placeholder="Added above the link" />
              </>
            ) : <p className="rounded-md bg-wash px-3 py-2 text-sm">Email isn&apos;t connected yet, so you&apos;ll get a link to send yourself.</p>}
            {children}
            <div className="flex justify-end gap-2"><button type="button" className="btn-plain" onClick={() => ref.current?.close()}>Close</button><Submit>{confirm}</Submit></div>
          </Form>
        )}
      </dialog>
    </>
  );
}
