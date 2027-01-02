import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { day, PageTitle, Pager, Tabs, when, withQuery } from "@/components/shell";
import { JobTag } from "@/components/work";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { JOB_PAGE, JOB_VIEWS, listJobs, type JobView } from "@/lib/work/jobs";

export const metadata: Metadata = { title: "Jobs" };
const LABEL: Record<JobView, string> = { active: "Active", unscheduled: "Needs a date", completed: "Completed", cancelled: "Cancelled" };
const NONE: Record<JobView, string> = { active: "No active jobs.", unscheduled: "Every open job has a date.", completed: "No completed jobs yet.", cancelled: "No cancelled jobs." };

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string; page?: string }> }) {
  const m = await requirePage("jobs.view");
  const s = await searchParams;
  const view = JOB_VIEWS.find((v) => v === s.view) ?? "active";
  const q = s.q?.slice(0, 200) ?? "";
  const page = Math.min(Math.max(1, Math.trunc(Number(s.page)) || 1), 10_000);
  const { rows, total } = await listJobs(readerOf(m), view, q, page);
  const office = allowed(m, "jobs.edit");
  const tz = m.settings.timezone;
  return (
    <>
      <span data-roomy hidden />
      <PageTitle title="Jobs" action={office && m.status === "active" && <Link href="/jobs/new" className="btn-primary">New job</Link>} />
      <Tabs label="Jobs" items={JOB_VIEWS.filter((v) => office || v !== "unscheduled").map((v) => ({ href: withQuery("/jobs", { view: v === "active" ? undefined : v }), label: LABEL[v], current: v === view }))} />
      <Form action="/jobs" className="mb-5 flex max-w-md gap-2">
        {view !== "active" && <input type="hidden" name="view" value={view} />}
        <input type="search" name="q" defaultValue={q} aria-label="Search jobs" placeholder="Job, number or customer" className="input" /><button className="btn-plain">Search</button>
      </Form>
      {rows.length ? (
        <table className="table">
          <thead><tr><th>Job</th><th className="max-sm:hidden">Customer</th><th className="max-md:hidden">Status</th><th>{view === "completed" ? "Completed" : view === "cancelled" ? "Created" : "Next visit"}</th></tr></thead>
          <tbody>
            {rows.map((j) => (
              <tr key={j.id}>
                <td><Link href={`/jobs/${j.id}`} className="link break-words">{j.title}</Link><span className="block text-sm text-soft">{j.number}<span className="sm:hidden">, {j.customer}</span></span></td>
                <td className="max-sm:hidden">{office ? <Link href={`/customers/${j.customerId}`} className="hover:underline">{j.customer}</Link> : j.customer}</td>
                <td className="max-md:hidden"><JobTag status={j.status} /></td>
                <td className="text-soft">{view === "completed" ? day(j.completedAt!, tz) : view === "cancelled" ? day(j.createdAt, tz) : j.nextVisit ? when(j.nextVisit, tz) : "None booked"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="border-t border-line py-6 text-soft">{q ? "No jobs match." : office ? NONE[view] : "No jobs here. Jobs you're assigned to show up once the office books them."}</p>}
      <Pager page={page} size={JOB_PAGE} total={total} href={(p) => withQuery("/jobs", { ...s, page: p })} />
    </>
  );
}
