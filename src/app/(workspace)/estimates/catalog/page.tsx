import type { Metadata } from "next";
import { archiveItem, saveItem } from "../actions";
import { EstimatesHeader } from "@/components/billing";
import { ConfirmForm, Field, Select, TextArea } from "@/components/form";
import { Tag } from "@/components/shell";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { listCatalog, type CatalogItem } from "@/lib/billing/catalog";
import { money, moneyInput } from "@/lib/format";

export const metadata: Metadata = { title: "Services and prices" };

const ItemFields = ({ i }: { i?: CatalogItem }) => (
  <>
    <Field label="Name" name="name" required maxLength={160} defaultValue={i?.name} placeholder="Interior painting" />
    <Select label="Type" name="kind" defaultValue={i?.kind ?? "service"} options={[["service", "Service"], ["product", "Product"]]} />
    <div className="grid grid-cols-2 gap-3">
      <Field label="Price" name="price" required inputMode="decimal" defaultValue={i && moneyInput(i.priceCents)} />
      <Field label="Per" name="unit" maxLength={20} defaultValue={i?.unit ?? ""} placeholder="hour, sq ft" />
    </div>
    <TextArea label="Description" name="description" maxLength={2000} rows={3} defaultValue={i?.description ?? ""} hint="Copied onto estimates and invoices, where it can be changed." />
    <label className="flex items-center gap-2"><input type="checkbox" name="taxable" value="1" defaultChecked={i?.taxable ?? true} className="size-4 accent-(--brand-ink)" />Taxed</label>
  </>
);

export default async function CatalogPage() {
  const m = await requirePage("estimates.view");
  const actor = readerOf(m);
  const edit = allowed(m, "catalog.manage") && m.status === "active";
  const [items, old] = await Promise.all([listCatalog(actor), edit ? listCatalog(actor, true) : []]);
  return (
    <>
      <span data-roomy hidden />
      <EstimatesHeader m={m} current="catalog" />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <p className="max-w-prose text-soft">What you sell and the usual price. Each estimate or invoice can use its own price. Changing one here doesn&apos;t change documents you already made.</p>
        {edit && <ConfirmForm primary action={saveItem.bind(null, null)} trigger="Add service or product" title="Add a service or product" confirm="Add" cancel="Cancel"><ItemFields /></ConfirmForm>}
      </div>
      {items.length ? (
        <table className="table">
          <thead><tr><th>Name</th><th className="text-right">Price</th><th className="max-sm:hidden">Tax</th>{edit && <th><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id}>
                <td><p className="font-semibold break-words">{i.name} {i.kind === "product" && <Tag tone="quiet">Product</Tag>}</p>{i.description && <p className="max-w-prose text-sm break-words whitespace-pre-wrap text-soft">{i.description}</p>}</td>
                <td className="text-right whitespace-nowrap tabular-nums">{money(i.priceCents, m.settings.currency)}{i.unit && <span className="text-soft"> per {i.unit}</span>}</td>
                <td className="max-sm:hidden">{i.taxable ? "Taxed" : "Not taxed"}</td>
                {edit && <td><div className="flex justify-end gap-4"><ConfirmForm link action={saveItem.bind(null, i.id)} trigger="Edit" title={`Edit ${i.name}`} confirm="Save" cancel="Cancel"><ItemFields i={i} /></ConfirmForm><ConfirmForm link danger action={archiveItem.bind(null, i.id, true)} trigger="Remove" title={`Stop offering ${i.name}?`} body="It leaves this list. Estimates and invoices that use it stay as they are, and you can bring it back." confirm="Remove" /></div></td>}
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="border-t border-line py-6 text-soft">Nothing here yet.{edit && " Add what you sell, and it fills in as you type on an estimate."}</p>}
      {old.length > 0 && (
        <details className="mt-8"><summary className="link cursor-pointer">No longer offered ({old.length})</summary>
          <ul className="mt-3 border-t border-line">{old.map((i) => <li key={i.id} className="flex items-center justify-between gap-4 border-b border-line py-3"><span>{i.name}</span><ConfirmForm link action={archiveItem.bind(null, i.id, false)} trigger="Offer again" title={`Offer ${i.name} again?`} confirm="Offer again" cancel="Cancel" /></li>)}</ul>
        </details>
      )}
    </>
  );
}
