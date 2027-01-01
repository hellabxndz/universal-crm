import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { FileText } from "lucide-react";
import { ConfirmForm, Field, TextArea } from "@/components/form";
import { FileUpload } from "@/components/record-client";
import { Empty, FollowUps, Panel, Timeline } from "@/components/record";
import { day, PageTitle, Tag } from "@/components/shell";
import { LeadStatusTag } from "@/components/leads";
import type { customerAddresses, customerContacts } from "@/db/schema";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { listFiles } from "@/lib/customers/files";
import { getCustomer } from "@/lib/customers/service";
import { canDeleteOthers, getTimeline, listFollowUps } from "@/lib/customers/timeline";
import { fileSize, money, phoneText, telHref, todayIn } from "@/lib/format";
import { isId } from "@/lib/input";
import { leadsOfCustomer } from "@/lib/sales/leads";
import { storageConfigured } from "@/lib/storage";
import { listAssignable } from "@/lib/workspace/people";
import { archiveCustomer, eraseCustomer, removeFile, removePartOf, savePartOf } from "../actions";

export const metadata: Metadata = { title: "Customer" };

const Reach = ({ phone, email }: { phone: string | null; email: string | null }) => (
  <>
    {phone && <p><a className="link" href={telHref(phone)}>{phoneText(phone)}</a></p>}
    {email && <p><a className="link break-all" href={`mailto:${email}`}>{email}</a></p>}
  </>
);

const ContactFields = ({ c }: { c?: typeof customerContacts.$inferSelect }) => (
  <>
    <Field label="Name" name="name" required maxLength={160} defaultValue={c?.name} />
    <Field label="Role" name="title" maxLength={120} defaultValue={c?.title ?? ""} placeholder="Spouse, property manager, billing" />
    <Field label="Phone" name="phone" type="tel" maxLength={40} defaultValue={c?.phone ?? ""} />
    <Field label="Email" name="email" type="email" defaultValue={c?.email ?? ""} />
  </>
);
const AddressFields = ({ a }: { a?: typeof customerAddresses.$inferSelect }) => (
  <>
    <Field label="Label" name="label" maxLength={60} defaultValue={a?.label ?? ""} placeholder="Home, warehouse, rental" />
    <Field label="Street address" name="line1" required maxLength={200} defaultValue={a?.line1} />
    <Field label="Unit or suite" name="line2" maxLength={200} defaultValue={a?.line2 ?? ""} />
    <Field label="City" name="city" maxLength={120} defaultValue={a?.city ?? ""} />
    <div className="grid grid-cols-2 gap-3">
      <Field label="State" name="region" maxLength={120} defaultValue={a?.region ?? ""} />
      <Field label="ZIP code" name="postalCode" maxLength={20} defaultValue={a?.postalCode ?? ""} />
    </div>
    <TextArea label="Access notes" name="accessNotes" maxLength={1000} rows={2} defaultValue={a?.accessNotes ?? ""} placeholder="Gate code, parking, pets" />
  </>
);

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const m = await requirePage("customers.view");
  const { id } = await params;
  const actor = readerOf(m);
  const found = isId(id) ? await getCustomer(actor, id) : null;
  if (!found) notFound();
  const { customer: c, contacts, addresses } = found;
  if (c.mergedIntoId) redirect(`/customers/${c.mergedIntoId}`);
  const subject = { type: "customer" as const, id };
  const sales = allowed(m, "leads.view");
  const [timeline, followUps, files, people, leads] = await Promise.all([
    getTimeline(actor, subject), listFollowUps(actor, subject), listFiles(actor, id), listAssignable(actor, "customers.view"), sales ? leadsOfCustomer(actor, id) : null,
  ]);
  const edit = allowed(m, "customers.edit") && m.status === "active";
  const today = todayIn(m.settings.timezone);
  const photos = files.filter((f) => f.previewType?.startsWith("image/"));
  const others = files.filter((f) => !f.previewType?.startsWith("image/"));
  const remove = (part: "contact" | "address", partId: string, what: string) => <ConfirmForm link danger action={removePartOf.bind(null, id, part, partId)} trigger="Remove" title={`Remove ${what}?`} confirm="Remove" />;
  return (
    <>
      <span data-roomy hidden />
      <PageTitle
        title={c.name}
        action={edit && (
          <>
            <Link href={`/customers/${id}/edit`} className="btn-plain">Edit</Link>
            {c.archivedAt
              ? <ConfirmForm action={archiveCustomer.bind(null, id, false)} trigger="Restore" title={`Restore ${c.name}?`} body="They appear in your customer list again." confirm="Restore" cancel="Cancel" />
              : <ConfirmForm action={archiveCustomer.bind(null, id, true)} trigger="Archive" title={`Archive ${c.name}?`} body="They leave your customer list. Their history stays and you can restore them any time." confirm="Archive" />}
            {allowed(m, "customers.delete") && <ConfirmForm danger action={eraseCustomer.bind(null, id)} trigger="Delete" title={`Delete ${c.name} for good?`} body="This erases their contacts, addresses, history, files and leads. It can't be undone. To keep the history, archive them instead." confirm="Delete for good" />}
          </>
        )}
      >
        {`${c.kind === "business" ? "Business" : "Person"}, added ${day(c.createdAt, m.settings.timezone)}`}
      </PageTitle>
      {(c.archivedAt || c.tags.length > 0) && <p className="-mt-5 mb-6 flex flex-wrap gap-1.5">{c.archivedAt && <Tag tone="warn">Archived</Tag>}{c.tags.map((t) => <Link key={t} href={`/customers?tag=${encodeURIComponent(t)}`}><Tag tone="quiet">{t}</Tag></Link>)}</p>}
      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[20rem_1fr]">
        <div>
          <Panel title="Contact" action={edit && <ConfirmForm small action={savePartOf.bind(null, id, "contact", null)} trigger="Add person" title="Add a contact person" confirm="Add" cancel="Cancel"><ContactFields /></ConfirmForm>}>
            {c.phone || c.email ? <Reach phone={c.phone} email={c.email} /> : <Empty>No phone or email.</Empty>}
            {contacts.map((p) => (
              <div key={p.id} className="mt-4">
                <p className="font-semibold">{p.name}{p.title && <span className="font-normal text-soft">, {p.title}</span>}</p>
                <Reach phone={p.phone} email={p.email} />
                {edit && <div className="flex gap-4"><ConfirmForm link action={savePartOf.bind(null, id, "contact", p.id)} trigger="Edit" title={`Edit ${p.name}`} confirm="Save" cancel="Cancel"><ContactFields c={p} /></ConfirmForm>{remove("contact", p.id, p.name)}</div>}
              </div>
            ))}
          </Panel>
          <Panel title="Addresses" action={edit && <ConfirmForm small action={savePartOf.bind(null, id, "address", null)} trigger="Add" title="Add an address" confirm="Add" cancel="Cancel"><AddressFields /></ConfirmForm>}>
            {addresses.length ? addresses.map((a) => (
              <div key={a.id} className="mb-4 last:mb-0">
                {a.label && <p className="font-semibold">{a.label}</p>}
                <address className="not-italic">{a.line1}{a.line2 && `, ${a.line2}`}<br />{[a.city, [a.region, a.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</address>
                {a.accessNotes && <p className="text-sm whitespace-pre-wrap text-soft">{a.accessNotes}</p>}
                {edit && <div className="flex gap-4"><ConfirmForm link action={savePartOf.bind(null, id, "address", a.id)} trigger="Edit" title="Edit address" confirm="Save" cancel="Cancel"><AddressFields a={a} /></ConfirmForm>{remove("address", a.id, "this address")}</div>}
              </div>
            )) : <Empty>None yet.</Empty>}
          </Panel>
          <FollowUps subject={subject} items={followUps} people={people} today={today} me={actor.userId} editable={edit} />
          {leads && (
            <Panel title="Leads" action={edit && !c.archivedAt && <Link href={`/leads/new?customer=${id}`} className="btn-plain btn-sm">Add</Link>}>
              {leads.own.length ? (
                <ul className="space-y-2">
                  {leads.own.map((l) => (
                    <li key={l.id} className="flex items-start justify-between gap-3">
                      <span><Link href={`/leads/${l.id}`} className="link">{l.summary ?? l.name}</Link>{l.valueCents !== null && <span className="block text-sm text-soft">{money(l.valueCents, l.currency)}</span>}</span>
                      <LeadStatusTag status={l.status} />
                    </li>
                  ))}
                </ul>
              ) : <Empty>None.</Empty>}
              {leads.referred.n > 0 && <p className="mt-3 text-sm text-soft">Referred {leads.referred.n} {leads.referred.n === 1 ? "lead" : "leads"}, {leads.referred.won} won.</p>}
            </Panel>
          )}
          <Panel title="Photos and documents">
            {photos.length > 0 && (
              <ul className="mb-3 grid grid-cols-3 gap-2">
                {photos.map((f) => (
                  <li key={f.id}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- private, behind a permission check and a short-lived link */}
                    <a href={`/files/${f.id}`} target="_blank" title={f.name}><img src={`/files/${f.id}`} alt={f.name} loading="lazy" className="aspect-square w-full rounded-md border border-line object-cover" /></a>
                    {edit && <ConfirmForm link danger action={removeFile.bind(null, f.id)} trigger="Delete" title={`Delete ${f.name}?`} body="The file is erased and can't be brought back." confirm="Delete file" />}
                  </li>
                ))}
              </ul>
            )}
            {others.length > 0 && (
              <ul className="mb-3 space-y-2">
                {others.map((f) => (
                  <li key={f.id} className="flex items-start gap-2">
                    <FileText size={18} className="mt-0.5 shrink-0 text-soft" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <a href={`/files/${f.id}`} target="_blank" className="link break-words">{f.name}</a>
                      <div className="flex gap-4 text-sm text-soft">{fileSize(f.size)}{edit && <ConfirmForm link danger action={removeFile.bind(null, f.id)} trigger="Delete" title={`Delete ${f.name}?`} body="The file is erased and can't be brought back." confirm="Delete file" />}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {!storageConfigured() ? <Empty>File storage isn&apos;t connected yet. Your provider can turn it on.</Empty> : edit ? <FileUpload customerId={id} /> : !files.length && <Empty>None.</Empty>}
          </Panel>
        </div>
        <Timeline subject={subject} items={timeline} today={today} timezone={m.settings.timezone} me={actor.userId} canDeleteAny={canDeleteOthers(m)} editable={edit} />
      </div>
    </>
  );
}
