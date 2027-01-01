import Link from "next/link";
import { PageTitle } from "@/components/shell";
import { requirePlatform } from "@/lib/auth/context";
import { INDUSTRIES, listTenants } from "@/lib/platform/service";
import { StatusTag } from "./status";

export default async function ConsolePage() {
  await requirePlatform();
  const tenants = await listTenants();
  return (
    <>
      <PageTitle title="Workspaces" action={<Link href="/console/new" className="btn-primary">New workspace</Link>}>One per customer. You see its setup, never the records inside.</PageTitle>
      {tenants.length ? (
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>Customer</th><th>Industry</th><th>People</th><th>Status</th></tr></thead>
            <tbody>
              {tenants.map((t) => (
                <tr key={t.id}>
                  <td><Link href={`/console/${t.id}`} className="link">{t.name}</Link><span className="block text-sm text-soft">{t.slug}</span></td>
                  <td>{INDUSTRIES[t.industry as keyof typeof INDUSTRIES] ?? t.industry}</td>
                  <td className="tabular-nums">{t.people}</td>
                  <td><StatusTag status={t.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="border-t border-line py-8 text-soft">No workspaces yet. Create one for your first customer.</p>}
    </>
  );
}
