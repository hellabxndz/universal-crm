import type { Metadata } from "next";
import Link from "next/link";
import { AgreementTag } from "@/components/portal-staff";
import { PortalFiles } from "@/components/portal-files";
import { day, PageTitle, Section } from "@/components/shell";
import { requirePortal } from "@/lib/portal/context";
import { portalDocuments } from "@/lib/portal/customer";

export const metadata: Metadata = { title: "Documents" };

export default async function PortalDocumentsPage() {
  const { hash } = await requirePortal();
  const { toSign, files, timezone: tz } = await portalDocuments(hash);
  return (
    <>
      <PageTitle title="Documents" />
      <Section title="To sign and signed">
        {toSign.length ? <ul className="-mt-3 divide-y divide-line">{toSign.map((d) => <li key={d.id} className="flex items-start justify-between gap-4 py-3"><div className="min-w-0"><Link href={`/portal/documents/${d.id}`} className="link break-words">{d.title}</Link><p className="text-sm text-soft">{d.decidedAt ? `${d.status === "signed" ? "Signed" : "Declined"} ${day(d.decidedAt, tz)}` : `Sent ${day(d.at, tz)}`}</p></div><AgreementTag status={d.status} /></li>)}</ul> : <p className="text-soft">Nothing to sign.</p>}
      </Section>
      <Section title="Photos and files">{files.length ? <PortalFiles files={files} /> : <p className="text-soft">None shared with you yet.</p>}</Section>
    </>
  );
}
