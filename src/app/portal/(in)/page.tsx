import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cancelBooked } from "../actions";
import { ConfirmForm } from "@/components/form";
import { day, Tag } from "@/components/shell";
import { visitDay, visitTime } from "@/components/work";
import { exact, phoneText, telHref } from "@/lib/format";
import { requirePortal } from "@/lib/portal/context";
import { portalHome } from "@/lib/portal/customer";

export const metadata: Metadata = { title: "Your account" };
const STATUS = { new: ["warn", "Received"], accepted: ["good", "Accepted"], declined: ["quiet", "Answered"] } as const;

export default async function PortalHomePage({ searchParams }: { searchParams: Promise<{ sent?: string }> }) {
  const { hash, me } = await requirePortal();
  const h = await portalHome(hash);
  const { sent } = await searchParams;
  const todo = [
    ...h.answer.map((e) => ({ href: `/e/${e.key}`, what: "Estimate to answer", title: `${e.title}, ${exact(e.cents, e.currency)}` })),
    ...h.sign.map((d) => ({ href: `/portal/documents/${d.id}`, what: "Document to sign", title: d.title })),
    ...h.owed.map((i) => ({ href: `/i/${i.key}`, what: `Invoice ${i.number} to pay`, title: `${i.title}, ${exact(i.left, i.currency)} left` })),
    ...(h.unread ? [{ href: "/portal/messages", what: "Messages", title: `${h.unread} new ${h.unread === 1 ? "message" : "messages"}` }] : []),
  ];
  const books = me.jobs && me.staff && me.settings.visitTypes.length > 0;
  const latest = new Date();
  latest.setHours(latest.getHours() + me.settings.noticeHours);
  return (
    <>
      {sent && <p role="status" className="mb-6 rounded-md bg-good-wash px-4 py-3 text-good">{sent === "visit" ? "Your visit is booked. It's listed below." : "Your request was sent. The answer shows up here."}</p>}
      <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">Hello, {me.name.split(" ")[0]}</h1>
      {me.settings.welcome && <p className="mt-2 max-w-prose whitespace-pre-wrap text-soft">{me.settings.welcome}</p>}
      {me.writable && <div className="mt-6 flex flex-wrap gap-2">{books && <Link href="/portal/book" className="btn-primary max-sm:h-12 max-sm:flex-1">Book a visit</Link>}<Link href="/portal/request" className={`${books ? "btn-plain" : "btn-primary"} max-sm:h-12 max-sm:flex-1`}>Ask for work</Link></div>}

      {todo.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-2 font-semibold">Waiting for you</h2>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {todo.map((t) => <li key={t.href}><Link href={t.href} className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-wash"><span className="min-w-0"><span className="block text-sm text-soft">{t.what}</span><span className="block font-semibold break-words">{t.title}</span></span><ChevronRight size={18} className="shrink-0 text-soft" aria-hidden /></Link></li>)}
          </ul>
        </section>
      )}

      {me.jobs && (
        <section className="mt-10">
          <h2 className="mb-2 font-semibold">Coming up</h2>
          {h.visits.length ? (
            <ul className="divide-y divide-line border-y border-line">
              {h.visits.map((v) => (
                <li key={v.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-4">
                  <div className="min-w-0">
                    <p className="font-semibold">{visitDay(v.startsAt, h.timezone)}, {visitTime(v, h.timezone)}</p>
                    <p className="break-words">{v.jobId ? <Link className="link" href={`/portal/jobs/${v.jobId}`}>{v.title}</Link> : v.title}</p>
                    {v.crew && <p className="text-sm text-soft">With {v.crew.join(" and ")}</p>}
                  </div>
                  {Boolean(v.mine) && me.writable && v.startsAt > latest && <ConfirmForm small danger action={cancelBooked.bind(null, v.id)} trigger="Cancel visit" title="Cancel this visit?" body={`${v.title}, ${visitDay(v.startsAt, h.timezone)}. The time is given to someone else.`} confirm="Cancel visit" cancel="Keep it" />}
                </li>
              ))}
            </ul>
          ) : <p className="text-soft">No visits booked.</p>}
        </section>
      )}

      {h.requests.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-2 font-semibold">What you asked for</h2>
          <ul className="divide-y divide-line border-y border-line">
            {h.requests.map((r) => (
              <li key={r.id} className="py-4">
                <div className="flex items-start justify-between gap-4"><p className="line-clamp-3 min-w-0 break-words whitespace-pre-wrap">{r.details}</p><Tag tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Tag></div>
                <p className="mt-1 text-sm text-soft">{day(r.at, h.timezone)}{r.jobId && me.jobs && <>, <Link className="link" href={`/portal/jobs/${r.jobId}`}>see the job</Link></>}</p>
                {r.reply && <p className="mt-2 max-w-prose border-l-2 border-line pl-3 break-words whitespace-pre-wrap">{r.reply}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(h.phone || h.email) && <p className="mt-10 text-sm text-soft">Need to talk? {h.phone && <a className="link" href={telHref(h.phone)}>{phoneText(h.phone)}</a>}{h.phone && h.email && " or "}{h.email && <a className="link break-all" href={`mailto:${h.email}`}>{h.email}</a>}</p>}
    </>
  );
}
