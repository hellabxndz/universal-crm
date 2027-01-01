import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { PageTitle, Pager, Tag, withQuery } from "@/components/shell";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { CUSTOMER_PAGE, listCustomers, listTags } from "@/lib/customers/service";
import { phoneText, telHref } from "@/lib/format";

export const metadata: Metadata = { title: "Customers" };
type Query = { q?: string; tag?: string; show?: string; sort?: string; page?: string };

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Query> }) {
  const m = await requirePage("customers.view");
  const s = await searchParams;
  const page = Math.min(Math.max(1, Math.trunc(Number(s.page)) || 1), 10_000);
  const filter = { q: s.q?.slice(0, 200), tag: s.tag, archived: s.show === "archived", sort: s.sort === "newest" ? ("newest" as const) : ("name" as const), page };
  const [{ rows, total }, tags] = await Promise.all([listCustomers(readerOf(m), filter), listTags(readerOf(m))]);
  const filtering = !!(s.q || s.tag || s.show);
  return (
    <>
      <PageTitle
        title="Customers"
        action={
          <>
            {allowed(m, "customers.merge") && <Link href="/customers/duplicates" className="btn-plain">Find duplicates</Link>}
            {allowed(m, "customers.edit") && m.status === "active" && <Link href="/customers/new" className="btn-primary">Add customer</Link>}
          </>
        }
      />
      <span data-roomy hidden />
      <Form action="/customers" role="search" className="mb-6 flex flex-wrap gap-2">
        <input type="search" name="q" defaultValue={s.q} aria-label="Search customers" placeholder="Name, phone, email or address" className="input min-w-52 flex-1" />
        {tags.length > 0 && <select name="tag" defaultValue={s.tag ?? ""} aria-label="Tag" className="input w-auto max-w-44"><option value="">Any tag</option>{tags.map((t) => <option key={t}>{t}</option>)}</select>}
        <select name="show" defaultValue={s.show ?? ""} aria-label="Show" className="input w-auto"><option value="">Current</option><option value="archived">Archived</option></select>
        <select name="sort" defaultValue={s.sort ?? ""} aria-label="Sort" className="input w-auto"><option value="">By name</option><option value="newest">Newest first</option></select>
        <button className="btn-plain">Search</button>
      </Form>
      {rows.length ? (
        <table className="table">
          <thead><tr><th>Name</th><th className="max-sm:hidden">Phone</th><th className="max-md:hidden">Email</th><th className="max-lg:hidden">Tags</th></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td>
                  <Link href={`/customers/${c.id}`} className="link">{c.name}</Link>
                  <span className="block text-sm break-all text-soft md:hidden">{c.phone ? <a href={telHref(c.phone)} className="sm:hidden">{phoneText(c.phone)}</a> : c.email}</span>
                </td>
                <td className="whitespace-nowrap max-sm:hidden">{c.phone && phoneText(c.phone)}</td>
                <td className="break-all max-md:hidden">{c.email}</td>
                <td className="max-lg:hidden"><span className="flex flex-wrap gap-1">{c.tags.map((t) => <Tag key={t} tone="quiet">{t}</Tag>)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="border-t border-line py-6 text-soft">{filtering || page > 1 ? <>No customers match. <Link href="/customers" className="link">Show all</Link></> : "No customers yet. Add your first one, or win a lead and its customer record is made for you."}</p>
      )}
      <Pager page={page} size={CUSTOMER_PAGE} total={total} href={(p) => withQuery("/customers", { ...s, page: p })} />
    </>
  );
}
