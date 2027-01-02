"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { bookTime } from "@/app/portal/actions";
import { Field, Form, Submit, TextArea } from "./form";

/** One row that scrolls sideways on a phone. */
export function PortalNav({ items }: { items: { href: string; label: string }[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="overflow-x-auto">
      <ul className="flex justify-between gap-4 sm:justify-start sm:gap-6">
        {items.map((i) => {
          const current = path === i.href || (i.href !== "/portal" && path.startsWith(`${i.href}/`));
          return <li key={i.href}><Link href={i.href} aria-current={current ? "page" : undefined} className={`block border-b-2 py-3 whitespace-nowrap ${current ? "border-brand-ink font-semibold text-brand-ink" : "border-transparent text-soft hover:text-ink"}`}>{i.label}</Link></li>;
        })}
      </ul>
    </nav>
  );
}

export function WhereFields({ addresses }: { addresses: { id: string; label: string }[] }) {
  const [where, setWhere] = useState(addresses[0]?.id ?? "new");
  return (
    <>
      {addresses.length > 0 && (
        <fieldset>
          <legend className="mb-1 font-semibold">Where</legend>
          {[...addresses, { id: "new", label: "Another address" }].map((a) => <label key={a.id} className="flex items-center gap-2 py-1.5"><input type="radio" name="address" value={a.id} checked={where === a.id} onChange={() => setWhere(a.id)} className="size-4 accent-(--brand-ink)" />{a.label}</label>)}
        </fieldset>
      )}
      {!addresses.length && <input type="hidden" name="address" value="new" />}
      {where === "new" && <Field label="Address" name="newAddress" required maxLength={400} autoComplete="street-address" />}
    </>
  );
}

type Day = { key: string; label: string; times: { at: string; label: string }[] };
export function TimePicker({ type, days, zone }: { type: string; days: Day[]; zone: string }) {
  const [day, setDay] = useState(days[0]!.key);
  const shown = days.find((d) => d.key === day) ?? days[0]!;
  return (
    <Form action={bookTime.bind(null, type)} className="max-w-xl space-y-6">
      <div>
        <label htmlFor="day" className="mb-1 block font-semibold">Day</label>
        <select id="day" className="input max-w-xs" value={shown.key} onChange={(e) => setDay(e.target.value)}>{days.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}</select>
      </div>
      <fieldset key={shown.key}>
        <legend className="mb-2 font-semibold">Start time</legend>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {shown.times.map((t) => (
            <label key={t.at} className="relative">
              <input type="radio" name="start" value={t.at} required className="peer absolute inset-0 size-full cursor-pointer opacity-0" />
              <span className="grid h-11 place-items-center rounded-md border border-field tabular-nums peer-checked:border-brand peer-checked:bg-brand peer-checked:font-semibold peer-checked:text-on-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-ink">{t.label}</span>
            </label>
          ))}
        </div>
        <p className="mt-2 text-sm text-soft">Times are {zone}.</p>
      </fieldset>
      <TextArea label="Anything we should know" name="notes" maxLength={2000} />
      <Submit className="btn-primary max-sm:h-12 max-sm:w-full">Book this time</Submit>
    </Form>
  );
}
