import type { Metadata } from "next";
import { Field, Form, Submit } from "@/components/form";
import { getHostTenant } from "@/lib/auth/context";
import { findInvitation } from "@/lib/auth/service";
import { ROLE_INFO } from "@/lib/permissions";
import { joinWorkspace } from "../../actions";

export const metadata: Metadata = { title: "Join", referrer: "no-referrer" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [inv, host] = [await findInvitation(token), await getHostTenant()];
  if (!inv || (host && host.id !== inv.tenantId))
    return (<><h1 className="text-2xl font-semibold">This invitation is no longer valid</h1><p className="mt-2 text-soft">It may have expired, been used, or been replaced. Ask the person who invited you for a new one.</p></>);
  return (
    <>
      <h1 className="text-2xl font-semibold">Join {inv.workspace}</h1>
      <p className="mt-2 text-soft">{inv.email} is invited as {ROLE_INFO[inv.role].label}.</p>
      <Form action={joinWorkspace.bind(null, token)} className="mt-6 space-y-5">
        <input type="hidden" name="username" value={inv.email} autoComplete="username" />
        {inv.hasAccount ? (
          <Field label="Your password" name="password" type="password" autoComplete="current-password" required hint="You already have an account with this email. Enter its password." />
        ) : (
          <>
            <Field label="Your name" name="name" autoComplete="name" required maxLength={120} />
            <Field label="Choose a password" name="password" type="password" autoComplete="new-password" minLength={12} required hint="At least 12 characters. A few unrelated words work well." />
          </>
        )}
        <Submit className="btn-primary w-full">Join workspace</Submit>
      </Form>
    </>
  );
}
