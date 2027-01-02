import type { Metadata } from "next";
import Link from "next/link";
import { day, PageTitle } from "@/components/shell";
import { JobTag, visitDay } from "@/components/work";
import { requirePortal } from "@/lib/portal/context";
import { portalJobs } from "@/lib/portal/customer";

export const metadata: Metadata = { title: "Jobs" };

export default async function PortalJobsPage() {
  const { hash } = await requirePortal("jobs");
  const { rows, timezone } = await portalJobs(hash);
  return (
    <>
      <PageTitle title="Jobs">What is planned, under way and done.</PageTitle>
      {rows.length ? (
        <ul className="divide-y divide-line border-y border-line">
          {rows.map((j) => (
            <li key={j.id} className="flex items-start justify-between gap-4 py-4">
              <div className="min-w-0"><Link href={`/portal/jobs/${j.id}`} className="link break-words">{j.title}</Link><p className="text-sm text-soft">Job {j.number}{j.status === "completed" ? `, finished ${day(j.completedAt!, timezone)}` : j.status !== "cancelled" && `, ${j.next ? `next visit ${visitDay(new Date(j.next), timezone)}` : "no visit booked yet"}`}</p></div>
              <JobTag status={j.status} />
            </li>
          ))}
        </ul>
      ) : <p className="text-soft">No jobs yet.</p>}
    </>
  );
}
