import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Field, Form, Submit } from "@/components/form";
import { getSession } from "@/lib/auth/context";
import { signOut, verifySecondStep } from "../../actions";

export const metadata: Metadata = { title: "Two-step sign-in" };

export default async function VerifyPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.mfaPending) redirect("/");
  return (
    <>
      <h1 className="text-2xl font-semibold">Enter your sign-in code</h1>
      <p className="mt-2 text-soft">Open your authenticator app for the 6-digit code. If you don&apos;t have your phone, use a recovery code.</p>
      <Form action={verifySecondStep} className="mt-6 space-y-5">
        <Field label="Code" name="code" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} required autoFocus />
        <Submit className="btn-primary w-full">Continue</Submit>
      </Form>
      <form action={signOut} className="mt-6"><button className="link cursor-pointer">Use a different account</button></form>
    </>
  );
}
