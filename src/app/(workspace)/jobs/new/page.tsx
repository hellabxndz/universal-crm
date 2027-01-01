import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { addJob } from "../actions";
import { Form, Submit } from "@/components/form";
import { PageTitle } from "@/components/shell";
import { JobFields } from "@/components/work";
import { ChooseCustomer } from "@/components/work-client";
import { readerOf, requirePage } from "@/lib/auth/context";
import { getCustomer } from "@/lib/customers/service";
import { isId } from "@/lib/input";
import { jobFromEstimate } from "@/lib/work/jobs";

export const metadata: Metadata = { title: "New job" };

export default async function NewJobPage({ searchParams }: { searchParams: Promise<{ customer?: string; estimate?: string }> }) {
  const m = await requirePage("jobs.edit");
  const s = await searchParams;
  const actor = readerOf(m);
  const from = s.estimate && isId(s.estimate) ? await jobFromEstimate(actor, s.estimate) : null;
  if (s.estimate && (!from?.customerId || from.status !== "approved")) notFound();
  const id = from?.customerId ?? s.customer;
  const found = id && isId(id) ? await getCustomer(actor, id) : null;
  if (!found || found.customer.mergedIntoId) return <><PageTitle title="New job">Who is it for?</PageTitle><ChooseCustomer path="/jobs/new" /></>;
  return (
    <>
      <PageTitle title="New job">{`For ${found.customer.name}${from ? `, from estimate ${from.number}` : ""}`}</PageTitle>
      <Form action={addJob.bind(null, found.customer.id, from?.id ?? null)} className="max-w-xl space-y-5">
        <JobFields values={{ title: from?.title, scope: from?.scope, addressId: found.addresses[0]?.id }} addresses={found.addresses} checklists={m.config.modules.jobs.settings.checklists} />
        <div className="flex items-center gap-5"><Submit>Create job</Submit><Link href={from ? `/estimates/${from.id}` : `/customers/${found.customer.id}`} className="link">Cancel</Link></div>
      </Form>
    </>
  );
}
