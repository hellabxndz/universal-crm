import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Field, Form, Submit } from "@/components/form";
import { getHostTenant, getMember } from "@/lib/auth/context";
import { signIn } from "../actions";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reset?: string; again?: string }> }) {
  const { reset, again } = await searchParams;
  const tenant = await getHostTenant();
  if (!again && (await getMember())) redirect("/home");
  if (tenant?.status === "draft")
    return (<><h1 className="text-2xl font-semibold">Almost ready</h1><p className="mt-2 text-soft">This workspace is still being set up. You&apos;ll get an invitation when it opens.</p></>);
  return (
    <>
      <h1 className="text-2xl font-semibold">Sign in</h1>
      {reset && <p role="status" className="mt-3 rounded-md bg-good-wash px-3 py-2 text-good">Your password is changed. Sign in with the new one.</p>}
      {again && <p role="status" className="mt-3 rounded-md bg-wash px-3 py-2">Sign in again to open the agency console.</p>}
      <Form action={signIn} className="mt-6 space-y-5">
        <Field label="Email" name="email" type="email" autoComplete="username" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        <Submit className="btn-primary w-full">Sign in</Submit>
      </Form>
      <p className="mt-6"><Link href="/forgot-password" className="link">Forgot your password?</Link></p>
    </>
  );
}
