import type { Metadata } from "next";
import Link from "next/link";
import { turnDown } from "./actions";
import { ConfirmForm, TextArea } from "@/components/form";
import { PageTitle, Tabs, Tag, when } from "@/components/shell";
import { visitDay, visitTime } from "@/components/work";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { addressLines, todayIn } from "@/lib/format";
import { bookedOnline, inboxCounts, listConversations, listRequests } from "@/lib/portal/staff";

export const metadata: Metadata = { title: "Inbox" };
const VIEWS = ["requests", "messages", "booked", "done"] as const;

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const m = await requirePage("portal.use");
  const asked = (await searchParams).view;
  const view = VIEWS.find((v) => v === asked) ?? "requests";
  const actor = readerOf(m), tz = m.settings.timezone;
  const jobs = m.config.modules.jobs.enabled;
  const [n, requests, talks, booked] = await Promise.all([inboxCounts(actor), view === "requests" || view === "done" ? listRequests(actor, view === "done") : [], view === "messages" ? listConversations(actor) : [], view === "booked" ? bookedOnline(actor) : []]);
  const label = { requests: `Requests${n.requests ? ` (${n.requests})` : ""}`, messages: `Messages${n.messages ? ` (${n.messages})` : ""}`, booked: "Booked online", done: "Answered requests" };
  const edit = m.status === "active";
  return (
    <>
      <PageTitle title="Inbox">What customers send and book in the customer portal.</PageTitle>
      <Tabs label="Inbox" items={VIEWS.filter((v) => v !== "booked" || jobs).map((v) => ({ href: v === "requests" ? "/inbox" : `/inbox?view=${v}`, label: label[v], current: v === view }))} />
      {(view === "requests" || view === "done") && (requests.length ? (
        <ul className="divide-y divide-line border-b border-line">
          {requests.map((r) => (
            <li key={r.id} className="py-5 first:pt-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4"><p><Link href={`/customers/${r.customerId}`} className="link">{r.customer}</Link>{r.by && r.by !== r.customer && <span className="text-soft">, {r.by}</span>} {r.status === "accepted" ? <Tag tone="good">Job created</Tag> : r.status === "declined" && <Tag tone="quiet">Closed</Tag>}</p><p className="text-sm text-soft">{when(r.at, tz)}</p></div>
              <p className="mt-1 max-w-prose break-words whitespace-pre-wrap">{r.details}</p>
              <p className="mt-1 text-sm text-soft">{[r.address ? addressLines(r.address).join(", ") : r.newAddress && `New address: ${r.newAddress}`, r.preferred && `When: ${r.preferred}`].filter(Boolean).join(". ")}</p>
              {r.reply && <p className="mt-2 max-w-prose border-l-2 border-line pl-3 break-words whitespace-pre-wrap">{r.reply}</p>}
              {r.jobId && r.job && <p className="mt-2"><Link href={`/jobs/${r.jobId}`} className="link">{r.job}</Link></p>}
              {view === "requests" && edit && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {allowed(m, "jobs.edit") && <Link href={`/jobs/new?request=${r.id}`} className="btn-primary btn-sm">Create job</Link>}
                  {allowed(m, "estimates.edit") && <Link href={`/estimates/new?customer=${r.customerId}`} className="btn-plain btn-sm">Write estimate</Link>}
                  <Link href={`/inbox/${r.customerId}`} className="btn-plain btn-sm">Message</Link>
                  <ConfirmForm small action={turnDown.bind(null, r.id)} trigger="Answer and close" title="Close this request" body="The customer sees your answer. Use this when there is no job to create." confirm="Close request" cancel="Cancel"><TextArea label="Your answer" name="reply" required maxLength={5000} /></ConfirmForm>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="text-soft">{view === "done" ? "None yet." : "No new requests."}</p>)}
      {view === "messages" && (talks.length ? (
        <ul className="divide-y divide-line border-b border-line">
          {talks.map((t) => (
            <li key={t.id} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0"><p><Link href={`/inbox/${t.id}`} className="link">{t.name}</Link> {t.unread > 0 && <Tag tone="warn">{t.unread} new</Tag>}</p><p className="truncate text-soft">{!t.fromCustomer && "You: "}{t.body}</p></div>
              <p className="text-sm whitespace-nowrap text-soft">{when(t.at, tz)}</p>
            </li>
          ))}
        </ul>
      ) : <p className="text-soft">No messages yet. Start one from a customer&apos;s record.</p>)}
      {view === "booked" && (booked.length ? (
        <ul className="divide-y divide-line border-b border-line">
          {booked.map((v) => (
            <li key={v.id} className="py-3">
              <p className="text-sm text-soft">{visitDay(v.startsAt, tz)}, {visitTime(v, tz)}</p>
              <p><span className={v.cancelledAt ? "line-through" : ""}>{v.title}</span>, <Link href={`/customers/${v.customerId}`} className="link">{v.customer}</Link> {v.cancelledAt && <Tag tone="bad">Cancelled</Tag>}</p>
              {v.notes && <p className="max-w-prose text-sm break-words whitespace-pre-wrap text-soft">{v.notes}</p>}
              {!v.cancelledAt && <p className="text-sm text-soft">{v.people}, <Link className="link" href={`/schedule?view=day&date=${todayIn(tz, v.startsAt)}`}>see that day</Link></p>}
            </li>
          ))}
        </ul>
      ) : <p className="text-soft">Nothing coming up. {m.config.modules.portal.settings.visitTypes.length ? "" : "Online booking is off until an owner adds kinds of visit under Settings, Customer portal."}</p>)}
    </>
  );
}
