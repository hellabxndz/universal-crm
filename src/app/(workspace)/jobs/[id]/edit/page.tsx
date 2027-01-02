import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { editJob } from "../../actions";
import { Form, Submit } from "@/components/form";
import { PageTitle } from "@/components/shell";
import { JobFields } from "@/components/work";
import { readerOf, requirePage } from "@/lib/auth/context";
import { getCustomer } from "@/lib/customers/service";
import { isId } from "@/lib/input";
import { getJob } from "@/lib/work/jobs";

export const metadata: Metadata = { title: "Edit job" };

export default async function EditJobPage({ params }: { params: Promise<{ id: string }> }) {
  const m = await requirePage("jobs.edit");
  const { id } = await params;
  const found = isId(id) ? await getJob(readerOf(m), id) : null;
  if (!found) notFound();
  const { job } = found;
  if (job.status === "completed" || job.status === "cancelled") redirect(`/jobs/${id}`);
  const customer = await getCustomer(readerOf(m), job.customerId);
  return (
    <>
      <PageTitle title={`Edit job ${job.number}`}>{`For ${found.customer.name}`}</PageTitle>
      <Form action={editJob.bind(null, id)} className="max-w-xl space-y-5">
        <JobFields values={job} addresses={customer?.addresses ?? []} />
        <div className="flex items-center gap-5"><Submit>Save</Submit><Link href={`/jobs/${id}`} className="link">Cancel</Link></div>
      </Form>
    </>
  );
}
