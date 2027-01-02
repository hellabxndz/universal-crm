import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ConfirmForm, Field, TextArea } from "@/components/form";
import { AgreementsPanel, PortalPanel } from "@/components/portal-staff";
import { Files } from "@/components/photos";
import { FileUpload } from "@/components/record-client";
import { EstimateList, InvoiceList } from "@/components/billing";
import { Empty, FollowUps, Panel, Timeline } from "@/components/record";
import { day, PageTitle, Tag } from "@/components/shell";
import { JobTag, VisitList } from "@/components/work";
import { VisitDialog } from "@/components/work-client";
import { LeadStatusTag } from "@/components/leads";
import type { customerAddresses, customerContacts } from "@/db/schema";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { estimatesOf } from "@/lib/billing/estimates";
import { balanceOf, invoicesOf } from "@/lib/billing/invoices";
import { listFiles } from "@/lib/customers/files";
import { getCustomer } from "@/lib/customers/service";
import { canDeleteOthers, getTimeline, listFollowUps } from "@/lib/customers/timeline";
import { money, phoneText, plusDays, telHref, todayIn } from "@/lib/format";
import { isId } from "@/lib/input";
import { leadsOfCustomer } from "@/lib/sales/leads";
import { portalOf } from "@/lib/portal/staff";
import { storageConfigured } from "@/lib/storage";
import { jobsOfCustomer } from "@/lib/work/jobs";
import { appointmentsFor } from "@/lib/work/schedule";
import { listAssignable } from "@/lib/workspace/people";
import { book } from "../../jobs/actions";
import { archiveCustomer, eraseCustomer, removePartOf, savePartOf } from "../actions";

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
  const works = allowed(m, "jobs.view"), bills = allowed(m, "invoices.view");
  const [timeline, followUps, files, people, leads, jobs, visits, crew, estimates, invoices, balance, portal] = await Promise.all([
    getTimeline(actor, subject), listFollowUps(actor, subject), listFiles(actor, id), listAssignable(actor, "customers.view"), sales ? leadsOfCustomer(actor, id) : null,
    works ? jobsOfCustomer(actor, id) : null, works ? appointmentsFor(actor, subject) : [], works ? listAssignable(actor, "jobs.view") : [],
    bills ? estimatesOf(actor, { customerId: id }) : null, bills ? invoicesOf(actor, { customerId: id }) : null, bills ? balanceOf(actor, id) : null, allowed(m, "portal.use") ? portalOf(actor, id) : null,
  ]);
  const edit = allowed(m, "customers.edit") && m.status === "active";
  const today = todayIn(m.settings.timezone);
  const add = edit && !c.archivedAt;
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
            {allowed(m, "customers.delete") && <ConfirmForm danger action={eraseCustomer.bind(null, id)} trigger="Delete" title={`Delete ${c.name} for good?`} body="This erases their contacts, addresses, history, files, leads, jobs and estimates. Customers with issued invoices can't be deleted. It can't be undone. To keep the history, archive them instead." confirm="Delete for good" />}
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
          {portal && <PortalPanel id={id} name={c.kind === "business" ? (contacts[0]?.name ?? c.name) : c.name} email={c.email} portal={portal} editable={add} timeZone={m.settings.timezone} />}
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
          {jobs && (
            <Panel title="Jobs" action={add && allowed(m, "jobs.edit") && <Link href={`/jobs/new?customer=${id}`} className="btn-plain btn-sm">Add</Link>}>
              {jobs.length ? <ul className="space-y-2">{jobs.map((j) => <li key={j.id} className="flex items-start justify-between gap-3"><span className="min-w-0"><Link href={`/jobs/${j.id}`} className="link break-words">{j.title}</Link><span className="block text-sm text-soft">{j.number}{j.completedAt && `, ${day(j.completedAt, m.settings.timezone)}`}</span></span><JobTag status={j.status} /></li>)}</ul> : <Empty>None.</Empty>}
            </Panel>
          )}
          {jobs && (
            <Panel title="Appointments" action={add && allowed(m, "jobs.edit") && <VisitDialog small trigger="Book" title={`Book time with ${c.name}`} action={book.bind(null, subject)} values={{ title: "", notes: "", date: plusDays(today, 1), time: "09:00", minutes: 60, people: [actor.userId] }} people={crew} needsTitle save="Book" />}>
              {visits.length ? <VisitList visits={visits.slice(0, 5)} people={crew} timeZone={m.settings.timezone} editable={edit && allowed(m, "jobs.edit")} showTitle /> : <Empty>None booked.</Empty>}
              {visits.length > 5 && <p className="mt-2 text-sm text-soft">{visits.length - 5} earlier. They&apos;re in the history.</p>}
            </Panel>
          )}
          {estimates && <Panel title="Estimates" action={add && allowed(m, "estimates.edit") && <Link href={`/estimates/new?customer=${id}`} className="btn-plain btn-sm">Add</Link>}>{estimates.length ? <EstimateList rows={estimates} /> : <Empty>None.</Empty>}</Panel>}
          {invoices && balance && (
            <Panel title="Invoices" action={add && allowed(m, "invoices.edit") && <Link href={`/invoices/new?customer=${id}`} className="btn-plain btn-sm">Add</Link>}>
              {invoices.length > 0 && <p className="mb-3">{balance.owed ? <><span className="font-semibold">{money(balance.owed, m.settings.currency)}</span> to pay{balance.late > 0 && <span className="font-semibold text-bad">, {money(balance.late, m.settings.currency)} overdue</span>}</> : "Nothing to pay."}</p>}
              {invoices.length ? <InvoiceList rows={invoices} /> : <Empty>None.</Empty>}
            </Panel>
          )}
          {portal && <AgreementsPanel id={id} portal={portal} files={files} editable={add && allowed(m, "agreements.send")} timeZone={m.settings.timezone} />}
          <Panel title="Photos and documents">
            <Files files={files} canShare={edit && !!portal} canDelete={() => edit} />
            {!storageConfigured() ? <Empty>File storage isn&apos;t connected yet. Your provider can turn it on.</Empty> : edit ? <FileUpload to={{ customer: id }} /> : !files.length && <Empty>None.</Empty>}
          </Panel>
        </div>
        <Timeline subject={subject} items={timeline} today={today} timezone={m.settings.timezone} me={actor.userId} canDeleteAny={canDeleteOthers(m)} editable={edit} />
      </div>
    </>
  );
}
