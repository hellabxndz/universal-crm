import type { Metadata } from "next";
import Link from "next/link";
import { Field, Form, Submit } from "@/components/form";
import { emailConfigured } from "@/lib/email";
import { askForReset } from "../actions";

export const metadata: Metadata = { title: "Reset your password" };
export const dynamic = "force-dynamic";

export default function ForgotPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold">Reset your password</h1>
      {emailConfigured() ? (
        <Form action={askForReset} className="mt-6 space-y-5">
          <Field label="Email" name="email" type="email" autoComplete="username" required />
          <Submit className="btn-primary w-full">Send reset link</Submit>
        </Form>
      ) : (
        <p className="mt-2 text-soft">Reset emails aren&apos;t connected yet. Contact your provider for a reset link.</p>
      )}
      <p className="mt-6"><Link href="/login" className="link">Back to sign in</Link></p>
    </>
  );
}
