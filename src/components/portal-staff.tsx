import Link from "next/link";
import { askToSign, giveAccess, makeNewLink, takeAccess } from "@/app/(workspace)/inbox/actions";
import type { portalOf } from "@/lib/portal/staff";
import { ConfirmForm, Field, Form, Select, Submit, TextArea } from "./form";
import { Empty, Panel } from "./record";
import { day, Tag, when } from "./shell";

type Portal = Awaited<ReturnType<typeof portalOf>>;
const STATUS = { sent: ["warn", "Waiting"], signed: ["good", "Signed"], declined: ["bad", "Declined"], cancelled: ["quiet", "Taken back"] } as const;
export const AgreementTag = ({ status }: { status: keyof typeof STATUS }) => <Tag tone={STATUS[status][0]}>{STATUS[status][1]}</Tag>;

/** On a customer's record: who can sign in, and the way to their conversation. */
export function PortalPanel({ id, name, email, portal: p, editable, timeZone }: { id: string; name: string; email: string | null; portal: Portal; editable: boolean; timeZone: string }) {
  const known = p.accounts.some((a) => a.email === email);
  return (
    <Panel title="Customer portal" action={(p.accounts.length > 0 || p.messages > 0) && <Link href={`/inbox/${id}`} className="btn-plain btn-sm">{p.unread ? `${p.unread} new` : "Messages"}</Link>}>
      {p.requests > 0 && <p className="mb-3"><Link href="/inbox" className="link">{p.requests} new {p.requests === 1 ? "request" : "requests"}</Link></p>}
      {p.accounts.length ? (
        <ul className="space-y-3">
          {p.accounts.map((a) => (
            <li key={a.id}>
              <p>{a.name}</p>
              <p className="text-sm break-all text-soft">{a.email}</p>
              <p className="text-sm text-soft">{a.lastSeenAt ? `Last here ${when(a.lastSeenAt, timeZone)}` : "Hasn't signed in yet"}</p>
              {editable && (
                <div className="flex flex-wrap items-start gap-x-4">
                  <Form action={makeNewLink.bind(null, a.id)} className="space-y-2"><Submit className="link cursor-pointer text-sm">New link</Submit></Form>
                  <ConfirmForm link danger action={takeAccess.bind(null, a.id)} trigger="Remove access" title={`Remove ${a.name}'s access?`} body="They're signed out right away and their links stop working. What they sent and signed stays." confirm="Remove access" />
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <Empty>Nobody can sign in yet. Give access so they can see their jobs, estimates and invoices, ask for work and message you.</Empty>}
      {editable && (
        <details className="mt-3">
          <summary className="link cursor-pointer text-sm">Give someone access</summary>
          <Form action={giveAccess.bind(null, id)} className="mt-3 space-y-4">
            <Field label="Name" name="name" required maxLength={160} defaultValue={known ? "" : name} />
            <Field label="Email" name="email" type="email" required defaultValue={known ? "" : (email ?? "")} hint="They sign in with links sent here. No password." />
            <Submit>Give access</Submit>
          </Form>
        </details>
      )}
    </Panel>
  );
}

export function AgreementsPanel({ id, portal: p, files, editable, timeZone }: { id: string; portal: Portal; files: { id: string; name: string; previewType: string | null }[]; editable: boolean; timeZone: string }) {
  const readable = files.filter((f) => f.previewType);
  return (
    <Panel title="Documents to sign" action={editable && p.accounts.length > 0 && (
      <ConfirmForm small action={askToSign.bind(null, id)} trigger="Send" title="Send a document to sign" body="They read and sign it in the portal. It can't be changed after you send it." confirm="Send" cancel="Cancel">
        <Field label="Title" name="title" required maxLength={160} placeholder="Service agreement" />
        {readable.length > 0 && <Select label="A file on their record" name="fileId" defaultValue="" options={[["", "None, I'll write the text"], ...readable.map((f) => [f.id, f.name] as const)]} />}
        <TextArea label={readable.length ? "Or the text" : "Text"} name="body" rows={8} maxLength={50000} hint={readable.length ? undefined : "To send a PDF instead, add it under Photos and documents first."} />
      </ConfirmForm>
    )}>
      {p.documents.length ? (
        <ul className="space-y-2">{p.documents.map((d) => <li key={d.id} className="flex items-start justify-between gap-3"><span className="min-w-0"><Link href={`/customers/${id}/documents/${d.id}`} className="link break-words">{d.title}</Link><span className="block text-sm text-soft">{d.status === "signed" ? `by ${d.signer}, ${day(d.decidedAt!, timeZone)}` : `sent ${day(d.createdAt, timeZone)}`}</span></span><AgreementTag status={d.status} /></li>)}</ul>
      ) : <Empty>{p.accounts.length ? "None." : "Give someone access to the portal first."}</Empty>}
    </Panel>
  );
}
