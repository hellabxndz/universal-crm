import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { reply } from "../actions";
import { Form, Submit, TextArea } from "@/components/form";
import { Messages } from "@/components/messages";
import { PageTitle } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { isId } from "@/lib/input";
import { getConversation, markRead } from "@/lib/portal/staff";

export const metadata: Metadata = { title: "Messages" };

export default async function ConversationPage({ params }: { params: Promise<{ customerId: string }> }) {
  const m = await requirePage("portal.use");
  const { customerId } = await params;
  const actor = readerOf(m);
  const c = isId(customerId) ? await getConversation(actor, customerId) : null;
  if (!c) notFound();
  const edit = m.status === "active";
  if (edit && c.messages.some((x) => x.fromCustomer && !x.readAt)) await markRead(actor, customerId);
  return (
    <>
      <PageTitle title={c.customer.name} action={<Link href={`/customers/${customerId}`} className="btn-plain">Customer record</Link>}>Messages in the customer portal. Everyone in the office sees them.</PageTitle>
      <div className="max-w-2xl">
        {c.messages.length ? <Messages items={c.messages} side="business" them={c.customer.name} timeZone={m.settings.timezone} /> : <p className="text-soft">No messages yet.</p>}
        {!c.readers || c.customer.archivedAt ? <p className="mt-8 rounded-md bg-wash px-4 py-3">{c.customer.archivedAt ? "This customer is archived, so they can't sign in." : <>Nobody here can sign in to the portal. <Link className="link" href={`/customers/${customerId}`}>Give someone access</Link> to write to them.</>}</p>
          : edit && <div className="mt-8 border-t border-line pt-6"><Form action={reply.bind(null, customerId)} clearWhenSaved className="space-y-3"><TextArea label="Your message" name="body" required maxLength={5000} rows={4} /><Submit>Send</Submit></Form></div>}
      </div>
    </>
  );
}
