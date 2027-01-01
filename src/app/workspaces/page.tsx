import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { Form, Submit } from "@/components/form";
import { platformName } from "@/lib/brand";
import { getHostTenant, requireSession } from "@/lib/auth/context";
import { listWorkspaces, platformRole } from "@/lib/auth/service";
import { ROLE_INFO } from "@/lib/permissions";
import { signOut } from "../(auth)/actions";
import { openWorkspace } from "./actions";

export const metadata: Metadata = { title: "Choose a workspace" };

export default async function WorkspacesPage() {
  if (await getHostTenant()) redirect("/");
  const session = await requireSession();
  const [workspaces, staff] = [await listWorkspaces(session.userId), await platformRole(session.userId)];
  if (staff && !workspaces.length) redirect("/console");
  const row = "flex w-full cursor-pointer items-center justify-between border-b border-line py-4 text-left hover:text-brand-ink";
  return (
    <main className="mx-auto max-w-md px-5 py-20">
      <h1 className="text-2xl font-semibold">Where to?</h1>
      <div className="mt-6 border-t border-line">
        {staff && <Link href="/console" className={row}><span><span className="block font-semibold">Agency console</span><span className="text-sm text-soft">{platformName()}</span></span><ChevronRight size={18} aria-hidden /></Link>}
        {workspaces.map((w) => (
          <Form key={w.id} action={openWorkspace.bind(null, w.id)} className="">
            <Submit className={row}><span><span className="block font-semibold">{w.name}</span><span className="text-sm text-soft">{ROLE_INFO[w.role].label}</span></span><ChevronRight size={18} aria-hidden /></Submit>
          </Form>
        ))}
      </div>
      {!staff && !workspaces.length && <p className="text-soft">You don&apos;t belong to an open workspace. Ask your administrator for an invitation.</p>}
      <form action={signOut} className="mt-8"><button className="link cursor-pointer">Sign out</button></form>
    </main>
  );
}
