import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CustomerForm } from "@/components/customer-form";
import { PageTitle } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { getCustomer, listTags } from "@/lib/customers/service";
import { isId } from "@/lib/input";
import { editCustomer } from "../../actions";

export const metadata: Metadata = { title: "Edit customer" };

export default async function EditCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const m = await requirePage("customers.edit");
  const { id } = await params;
  const found = isId(id) ? await getCustomer(readerOf(m), id) : null;
  if (!found) notFound();
  return (
    <>
      <PageTitle title={`Edit ${found.customer.name}`} />
      <CustomerForm action={editCustomer.bind(null, id)} values={found.customer} tags={await listTags(readerOf(m))} save="Save" cancelHref={`/customers/${id}`} />
    </>
  );
}
