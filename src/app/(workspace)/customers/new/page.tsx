import type { Metadata } from "next";
import { CustomerForm } from "@/components/customer-form";
import { PageTitle } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { listTags } from "@/lib/customers/service";
import { addCustomer } from "../actions";

export const metadata: Metadata = { title: "Add customer" };

export default async function NewCustomerPage() {
  const m = await requirePage("customers.edit");
  return (
    <>
      <PageTitle title="Add customer">Only a name is needed. You can add addresses, contacts and files next.</PageTitle>
      <CustomerForm action={addCustomer} tags={await listTags(readerOf(m))} save="Add customer" cancelHref="/customers" />
    </>
  );
}
