import type { Metadata } from "next";
import Link from "next/link";
import { ConfirmForm } from "@/components/form";
import { PageTitle } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { listDuplicates, type Match } from "@/lib/customers/duplicates";
import { phoneText } from "@/lib/format";
import { merge, notDuplicates } from "../actions";

export const metadata: Metadata = { title: "Duplicates" };

export default async function DuplicatesPage() {
  const m = await requirePage("customers.merge");
  const pairs = await listDuplicates(readerOf(m));
  const side = (keep: Match, other: Match) => (
    <div className="min-w-0">
      <Link href={`/customers/${keep.id}`} className="link">{keep.name}</Link>
      <p className="text-sm break-all text-soft">{keep.email ?? "No email"}</p>
      <p className="text-sm text-soft">{keep.phone ? phoneText(keep.phone) : "No phone"}</p>
      {m.status === "active" && (
        <div className="mt-2">
          <ConfirmForm small action={merge.bind(null, keep.id, other.id)} trigger="Keep this one" title={`Merge into ${keep.name}?`} body="Everything on the other record moves here: contacts, addresses, history, files and leads. A different email or phone is kept as a contact. A merge can't be undone." confirm="Merge" cancel="Cancel" />
        </div>
      )}
    </div>
  );
  return (
    <>
      <PageTitle title="Possible duplicates">Customers who share an email, phone number or name. Choose which record to keep and the other is merged into it.</PageTitle>
      <ul className="border-t border-line">
        {pairs.map(({ a, b, why }) => (
          <li key={a.id + b.id} className="border-b border-line py-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm font-semibold text-soft">{why.replace(/^./, (x) => x.toUpperCase())}</span>
              {m.status === "active" && <ConfirmForm link action={notDuplicates.bind(null, a.id, b.id)} trigger="These are different customers" title="Keep both customers?" body="This pair won't be suggested again." confirm="Keep both" cancel="Cancel" />}
            </div>
            <div className="grid grid-cols-2 gap-6">{side(a, b)}{side(b, a)}</div>
          </li>
        ))}
      </ul>
      {!pairs.length && <p className="py-6 text-soft">No duplicates found.</p>}
    </>
  );
}
