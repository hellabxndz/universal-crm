import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { brandStyle } from "@/lib/brand";
import { getHostTenant } from "@/lib/auth/context";
import { findTenant } from "@/lib/auth/service";
import { publicForm } from "@/lib/sales/forms";
import { RequestForm } from "./request-form";

export const metadata: Metadata = { title: "Contact us", robots: { index: false } };

/** A customer's public lead form, at their own address and in their own colors. Embeddable anywhere. */
export default async function PublicFormPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ sent?: string }> }) {
  const { key } = await params;
  const [form, host] = [await publicForm(key), await getHostTenant()];
  if (!form || (host && host.id !== form.tenantId)) notFound();
  const tenant = host ?? (await findTenant({ id: form.tenantId }));
  if (!tenant) notFound();
  return (
    <main style={brandStyle(tenant.color)} className="mx-auto max-w-lg px-5 py-8">
      <p className="text-soft">{tenant.name}</p>
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">{form.heading}</h1>
      {(await searchParams).sent ? <p role="status" className="rounded-md bg-good-wash px-3 py-2 text-good">Thank you. We&apos;ve received your request and will be in touch.</p> : <RequestForm formKey={key} />}
    </main>
  );
}
