import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { askForWork } from "../../actions";
import { Field, Form, Submit, TextArea } from "@/components/form";
import { WhereFields } from "@/components/portal";
import { PageTitle } from "@/components/shell";
import { requirePortal } from "@/lib/portal/context";
import { portalAddresses } from "@/lib/portal/customer";

export const metadata: Metadata = { title: "Ask for work" };

export default async function RequestPage() {
  const { hash, me } = await requirePortal();
  if (!me.writable) redirect("/portal");
  const addresses = (await portalAddresses(hash)).map((a) => ({ id: a.id, label: [a.label, a.line1, a.city].filter(Boolean).join(", ") }));
  return (
    <>
      <PageTitle title="Ask for work">Tell us what you need. We&apos;ll answer here.</PageTitle>
      <Form action={askForWork} className="max-w-xl space-y-5">
        <TextArea label="What do you need?" name="details" required rows={6} maxLength={5000} />
        <WhereFields addresses={addresses} />
        <Field label="When suits you?" name="preferred" maxLength={300} placeholder="Weekday mornings" />
        <div className="flex items-center gap-5"><Submit>Send request</Submit><Link href="/portal" className="link">Cancel</Link></div>
      </Form>
    </>
  );
}
