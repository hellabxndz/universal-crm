import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { Filters, InvoicesHeader, InvoiceTag } from "@/components/billing";
import { calendarDay, Pager, withQuery } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { INVOICE_PAGE, INVOICE_VIEWS, listInvoices, type InvoiceView } from "@/lib/billing/invoices";
import { money } from "@/lib/format";

export const metadata: Metadata = { title: "Invoices" };
const LABEL: Record<InvoiceView, string> = { all: "All", draft: "Drafts", unpaid: "Unpaid", overdue: "Overdue", paid: "Paid", void: "Void" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string; page?: string }> }) {
  const m = await requirePage("invoices.view");
  const s = await searchParams;
  const view = INVOICE_VIEWS.find((v) => v === s.view) ?? "all";
  const q = s.q?.slice(0, 200) ?? "";
  const page = Math.min(Math.max(1, Math.trunc(Number(s.page)) || 1), 10_000);
  const { rows, total } = await listInvoices(readerOf(m), view, q, page);
  return (
    <>
      <span data-roomy hidden />
      <InvoicesHeader m={m} current="list" />
      <Filters label="Status" items={INVOICE_VIEWS.map((v) => ({ href: withQuery("/invoices", { view: v === "all" ? undefined : v, q }), label: LABEL[v], current: v === view }))} />
      <Form action="/invoices" className="mb-5 flex max-w-md gap-2">{view !== "all" && <input type="hidden" name="view" value={view} />}<input type="search" name="q" defaultValue={q} aria-label="Search invoices" placeholder="Title, number or customer" className="input" /><button className="btn-plain">Search</button></Form>
      {rows.length ? (
        <table className="table">
          <thead><tr><th>Invoice</th><th className="max-sm:hidden">Customer</th><th>Status</th><th className="text-right max-sm:hidden">Total</th><th className="text-right">Left to pay</th><th className="max-md:hidden">Next due</th></tr></thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.id}>
                <td><Link href={`/invoices/${i.id}`} className="link break-words">{i.title}</Link><span className="block text-sm text-soft">{i.number ?? "Draft"}<span className="sm:hidden">, {i.customer}</span></span></td>
                <td className="max-sm:hidden"><Link href={`/customers/${i.customerId}`} className="hover:underline">{i.customer}</Link></td>
                <td><InvoiceTag i={i} /></td>
                <td className="text-right tabular-nums max-sm:hidden">{money(i.totalCents, i.currency)}</td>
                <td className="text-right tabular-nums">{i.status === "issued" ? money(i.totalCents - i.paidCents, i.currency) : ""}</td>
                <td className="whitespace-nowrap text-soft max-md:hidden">{i.status === "issued" && i.nextDue && i.paidCents < i.totalCents && calendarDay(i.nextDue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="border-t border-line py-6 text-soft">{q || view !== "all" ? "No invoices here." : "No invoices yet. Make one from an approved estimate, a job or the button above."}</p>}
      <Pager page={page} size={INVOICE_PAGE} total={total} href={(p) => withQuery("/invoices", { ...s, page: p })} />
    </>
  );
}
