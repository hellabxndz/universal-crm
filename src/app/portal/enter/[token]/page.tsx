import type { Metadata } from "next";
import Link from "next/link";
import { enter } from "../../actions";
import { Form, Submit } from "@/components/form";
import { PortalDoor } from "@/components/public-page";
import { portalBusiness, signInBusiness } from "@/lib/portal/context";
import { peekLink } from "@/lib/portal/customer";

export const metadata: Metadata = { title: "Open your account", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Opening the link changes nothing; pressing the button uses it up. Mail programs open links on their own. */
export default async function EnterPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await peekLink(token);
  if (!link) {
    const here = await signInBusiness();
    return (
      <PortalDoor b={here && (await portalBusiness(here.id))} title="This link doesn't work any more">
        <p className="text-soft">Each link works once and only for a while.</p>
        {here && <p className="mt-4"><Link href="/portal/sign-in" className="link">Ask for a new one</Link></p>}
      </PortalDoor>
    );
  }
  const b = await portalBusiness(link.tenantId);
  return (
    <PortalDoor b={b} title={`Hello, ${link.name}`}>
      <p className="mb-5 text-soft">Open your account with {b.name} on this device. You stay signed in until you sign out.</p>
      <Form action={enter.bind(null, token)}><Submit className="btn-primary w-full">Open my account</Submit></Form>
    </PortalDoor>
  );
}
