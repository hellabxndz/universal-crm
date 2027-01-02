"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { moveTo } from "@/app/(workspace)/leads/actions";
import { money } from "@/lib/format";
import { leadValueByCurrency } from "@/lib/sales/pipeline-summary";
import type { Option } from "@/lib/modules/registry";

export type Card = { id: string; name: string; summary: string | null; stage: string; value: string | null; valueCents: number | null; currency: string; assignee: string | null; due: { text: string; late: boolean } | null; age: string };

/** Drag a card to another column, or use its own stage menu: the same move for keyboards and phones. */
export function Board({ stages, cards, editable }: { stages: Option[]; cards: Card[]; editable: boolean }) {
  const [shown, move] = useOptimistic(cards, (all: Card[], m: { id: string; stage: string }) => all.map((c) => (c.id === m.id ? { ...c, stage: m.stage } : c)));
  const [, start] = useTransition();
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const go = (id: string, stage: string) => {
    if (shown.find((c) => c.id === id)?.stage === stage) return;
    start(async () => {
      move({ id, stage });
      setError((await moveTo(id, stage))?.error);
    });
  };
  return (
    <>
      {error && <p role="alert" className="mb-4 rounded-md bg-bad-wash px-3 py-2 text-bad">{error}</p>}
      <div className="lead-board flex snap-x scroll-px-2 items-stretch gap-3 overflow-x-auto px-1 pb-4 md:snap-none">
        {stages.map((s) => {
          const mine = shown.filter((c) => c.stage === s.key);
          const totals = leadValueByCurrency(mine);
          return (
            <section
              key={s.key} aria-label={s.name}
              className="lead-stage flex min-h-72 w-[17rem] shrink-0 snap-start flex-col p-3 md:w-auto md:min-w-[13.5rem] md:flex-1"
              data-drop-target={over === s.key ? "" : undefined}
              onDragOver={(e) => { if (editable) { e.preventDefault(); setOver(s.key); } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
              onDrop={(e) => { e.preventDefault(); setOver(null); go(e.dataTransfer.getData("text/lead"), s.key); }}
            >
              <h2 className="lead-stage-heading">
                <span className="min-w-0 flex flex-wrap items-center gap-2 font-semibold">{s.name} <span className="lead-stage-count">{mine.length}</span></span>
                {totals.length > 0 && <span className="text-sm text-soft tabular-nums">{totals.map(([currency, cents]) => <span key={currency} className="block">{money(cents, currency)}</span>)}</span>}
              </h2>
              <ul className="space-y-2">
                {mine.map((c) => (
                  <li key={c.id} draggable={editable} onDragStart={(e) => { e.dataTransfer.setData("text/lead", c.id); e.dataTransfer.effectAllowed = "move"; }}
                    className={`lead-card p-3 ${editable ? "cursor-grab active:cursor-grabbing" : ""}`}>
                    <div className="flex items-start justify-between gap-2">
                      <Link href={`/leads/${c.id}`} draggable={false} className="link min-w-0 break-words">{c.name}</Link>
                      {c.value && <span className="font-semibold">{c.value}</span>}
                    </div>
                    {c.summary && <p className="break-words">{c.summary}</p>}
                    <p className="mt-1 text-sm text-soft">{c.assignee ?? "Nobody assigned"}, {c.age}</p>
                    {c.due && <p className={`text-sm ${c.due.late ? "font-semibold text-bad" : "text-soft"}`}>{c.due.text}</p>}
                    {editable && (
                      <select aria-label={`Stage for ${c.name}`} value={c.stage} onChange={(e) => go(c.id, e.target.value)} className="lead-stage-picker mt-3 h-8 w-full cursor-pointer rounded border border-line bg-white px-2 text-sm text-soft">
                        {stages.map((o) => <option key={o.key} value={o.key}>{o.name}</option>)}
                      </select>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
