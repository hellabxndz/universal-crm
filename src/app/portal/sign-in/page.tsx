import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requestLink } from "../actions";
import { Field, Form, Submit } from "@/components/form";
import { PortalDoor } from "@/components/public-page";
import { emailConfigured } from "@/lib/email";
import { getPortal, portalBusiness, signInBusiness } from "@/lib/portal/context";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function PortalSignInPage({ searchParams }: { searchParams: Promise<{ business?: string }> }) {
  if (await getPortal()) redirect("/portal");
  const { business: slug } = await searchParams;
  const t = await signInBusiness(slug);
  if (!t) notFound();
  const b = await portalBusiness(t.id);
  return (
    <PortalDoor b={b} title={`Sign in to ${b.name}`}>
      {emailConfigured() ? (
        <>
          <p className="mb-5 text-soft">Enter the email {b.name} has for you. We&apos;ll send a link that signs you in, so there&apos;s no password to remember.</p>
          <Form action={requestLink.bind(null, slug ?? null)}><Field label="Email" name="email" type="email" required autoComplete="email" autoFocus /><Submit className="btn-primary w-full">Email me a link</Submit></Form>
        </>
      ) : <p>Sign-in links can&apos;t be emailed right now. Ask {b.name} to send you one.</p>}
    </PortalDoor>
  );
}
