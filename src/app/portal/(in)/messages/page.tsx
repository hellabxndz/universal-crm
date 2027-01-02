import type { Metadata } from "next";
import { write } from "../../actions";
import { Form, Submit, TextArea } from "@/components/form";
import { Messages } from "@/components/messages";
import { PageTitle } from "@/components/shell";
import { portalBusiness, requirePortal } from "@/lib/portal/context";
import { portalConversation } from "@/lib/portal/customer";

export const metadata: Metadata = { title: "Messages" };

export default async function PortalMessagesPage() {
  const { hash, me } = await requirePortal();
  const [{ messages, timezone }, b] = [await portalConversation(hash), await portalBusiness(me.tenantId)];
  return (
    <>
      <PageTitle title="Messages">{`Write to ${b.name}. Everyone who can sign in for you sees this.`}</PageTitle>
      <div className="max-w-2xl">
        {messages.length > 0 && <div className="mb-8"><Messages items={messages} side="customer" them={b.name} timeZone={timezone} /></div>}
        {me.writable && <Form action={write} clearWhenSaved className="space-y-3"><TextArea label="Your message" name="body" required maxLength={5000} rows={4} /><Submit className="btn-primary max-sm:h-12 max-sm:w-full">Send</Submit></Form>}
      </div>
    </>
  );
}
