import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { addJob } from "../actions";
import { Form, Submit } from "@/components/form";
import { PageTitle } from "@/components/shell";
import { JobFields } from "@/components/work";
import { ChooseCustomer } from "@/components/work-client";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { getCustomer } from "@/lib/customers/service";
import { isId } from "@/lib/input";
import { openRequest } from "@/lib/portal/staff";
import { jobFromEstimate } from "@/lib/work/jobs";

export const metadata: Metadata = { title: "New job" };

export default async function NewJobPage({ searchParams }: { searchParams: Promise<{ customer?: string; estimate?: string; request?: string }> }) {
  const m = await requirePage("jobs.edit");
  const s = await searchParams;
  const actor = readerOf(m);
  const from = s.estimate && isId(s.estimate) ? await jobFromEstimate(actor, s.estimate) : null;
  if (s.estimate && (!from?.customerId || from.status !== "approved")) notFound();
  const asked = s.request && isId(s.request) && allowed(m, "portal.use") ? await openRequest(actor, s.request) : null;
  if (s.request && !asked) redirect("/inbox?view=done");
  const id = from?.customerId ?? asked?.customerId ?? s.customer;
  const found = id && isId(id) ? await getCustomer(actor, id) : null;
  if (!found || found.customer.mergedIntoId) return <><PageTitle title="New job">Who is it for?</PageTitle><ChooseCustomer path="/jobs/new" /></>;
  return (
    <>
      <PageTitle title="New job">{`For ${found.customer.name}${from ? `, from estimate ${from.number}` : asked ? ", from their request" : ""}`}</PageTitle>
      {asked?.newAddress && <p className="mb-5 max-w-xl rounded-md bg-warn-wash px-4 py-3 text-warn">They gave an address that isn&apos;t on their record: <span className="font-semibold">{asked.newAddress}</span>. Add it on <Link href={`/customers/${found.customer.id}`} className="font-semibold underline">their record</Link> first to choose it here.</p>}
      <Form action={addJob.bind(null, found.customer.id, { estimate: from?.id, request: asked?.id })} className="max-w-xl space-y-5">
        <JobFields values={{ title: from?.title, scope: from?.scope, addressId: asked ? (asked.addressId ?? (asked.newAddress ? undefined : found.addresses[0]?.id)) : found.addresses[0]?.id, customerInstructions: asked && [asked.details, asked.preferred && `When: ${asked.preferred}`].filter(Boolean).join("\n\n").slice(0, 5000) }} addresses={found.addresses} checklists={m.config.modules.jobs.settings.checklists} />
        <div className="flex items-center gap-5"><Submit>Create job</Submit><Link href={from ? `/estimates/${from.id}` : asked ? "/inbox" : `/customers/${found.customer.id}`} className="link">Cancel</Link></div>
      </Form>
    </>
  );
}
