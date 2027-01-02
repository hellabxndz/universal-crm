import Link from "next/link";
import { allowed, type Member } from "@/lib/auth/context";
import type { EstimateRow } from "@/lib/billing/estimates";
import type { InvoiceRow } from "@/lib/billing/invoices";
import type { TimelineItem } from "@/lib/customers/timeline";
import { money } from "@/lib/format";
import { headline } from "./record";
import { PageTitle, Tabs, Tag, when } from "./shell";

export function InvoiceTag({ i }: { i: Pick<InvoiceRow, "status" | "overdue" | "totalCents" | "paidCents"> }) {
  if (i.status === "draft") return <Tag tone="quiet">Draft</Tag>;
  if (i.status === "void") return <Tag tone="quiet">Void</Tag>;
  if (i.paidCents >= i.totalCents) return <Tag tone="good">Paid</Tag>;
  if (i.overdue) return <Tag tone="bad">Overdue</Tag>;
  return <Tag tone="warn">{i.paidCents ? "Part paid" : "Unpaid"}</Tag>;
}
export function EstimateTag({ e }: { e: Pick<EstimateRow, "status" | "expired"> }) {
  if (e.status === "sent") return e.expired ? <Tag tone="bad">Expired</Tag> : <Tag tone="warn">Waiting for answer</Tag>;
  return e.status === "approved" ? <Tag tone="good">Approved</Tag> : e.status === "declined" ? <Tag tone="bad">Declined</Tag> : <Tag tone="quiet">Draft</Tag>;
}

export function EstimatesHeader({ m, current }: { m: Member; current: "list" | "catalog" }) {
  return (
    <>
      <PageTitle title="Estimates" action={current === "list" && allowed(m, "estimates.edit") && m.status === "active" && <Link href="/estimates/new" className="btn-primary">New estimate</Link>} />
      <Tabs label="Estimates" items={[{ href: "/estimates", label: "Estimates", current: current === "list" }, { href: "/estimates/catalog", label: "Services and prices", current: current === "catalog" }]} />
    </>
  );
}
export function InvoicesHeader({ m, current }: { m: Member; current: "list" | "report" }) {
  return (
    <>
      <PageTitle title="Invoices" action={current === "list" && allowed(m, "invoices.edit") && m.status === "active" && <Link href="/invoices/new" className="btn-primary">New invoice</Link>} />
      {allowed(m, "finance.view") && <Tabs label="Invoices" items={[{ href: "/invoices", label: "Invoices", current: current === "list" }, { href: "/invoices/report", label: "Money report", current: current === "report" }]} />}
    </>
  );
}
/** Quick filters for a list, inside its tab. */
export const Filters = ({ label, items }: { label: string; items: { href: string; label: string; current: boolean }[] }) => (
  <nav aria-label={label} className="mb-5 flex flex-wrap gap-1.5">{items.map((i) => <Link key={i.href} href={i.href} aria-current={i.current ? "page" : undefined} className={`rounded px-3 py-1.5 text-sm font-semibold ${i.current ? "bg-brand text-on-brand" : "bg-wash text-soft hover:bg-line"}`}>{i.label}</Link>)}</nav>
);

export const EstimateList = ({ rows }: { rows: EstimateRow[] }) => <ul className="space-y-2">{rows.map((e) => <li key={e.id} className="flex items-start justify-between gap-3"><span className="min-w-0"><Link href={`/estimates/${e.id}`} className="link break-words">{e.title}</Link><span className="block text-sm text-soft">{e.number}, {money(e.totalCents, e.currency)}</span></span><EstimateTag e={e} /></li>)}</ul>;
export const InvoiceList = ({ rows }: { rows: InvoiceRow[] }) => <ul className="space-y-2">{rows.map((i) => <li key={i.id} className="flex items-start justify-between gap-3"><span className="min-w-0"><Link href={`/invoices/${i.id}`} className="link break-words">{i.title}</Link><span className="block text-sm text-soft">{i.number ? `${i.number}, ` : ""}{money(i.totalCents, i.currency)}</span></span><InvoiceTag i={i} /></li>)}</ul>;

export const History = ({ items, timezone }: { items: TimelineItem[]; timezone: string }) => (
  <ol className="space-y-3">{items.map((e) => <li key={e.id}><p className="break-words">{headline(e, timezone)}</p>{e.details.note != null && <p className="text-sm break-words whitespace-pre-wrap">{String(e.details.note)}</p>}<p className="text-sm text-soft">{e.who && `${e.who}, `}{when(e.at, timezone)}</p></li>)}</ol>
);
