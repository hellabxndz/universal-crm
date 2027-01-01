import type { Metadata } from "next";
import Link from "next/link";
import { Field, Form, Submit } from "@/components/form";
import { resetLinkWorks } from "@/lib/auth/service";
import { choosePassword } from "../../actions";

export const metadata: Metadata = { title: "Choose a password", referrer: "no-referrer" };

export default async function ResetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!(await resetLinkWorks(token)))
    return (<><h1 className="text-2xl font-semibold">This link has expired</h1><p className="mt-2 text-soft">Each link works once, for an hour.</p><p className="mt-6"><Link href="/forgot-password" className="link">Get a new link</Link></p></>);
  return (
    <>
      <h1 className="text-2xl font-semibold">Choose a password</h1>
      <Form action={choosePassword.bind(null, token)} className="mt-6 space-y-5">
        <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={12} required hint="At least 12 characters. A few unrelated words work well." />
        <Submit className="btn-primary w-full">Save password</Submit>
      </Form>
    </>
  );
}
