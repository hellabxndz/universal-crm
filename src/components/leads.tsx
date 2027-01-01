import Form from "next/form";
import Link from "next/link";
import type { LeadStatus } from "@/db/schema";
import type { Member } from "@/lib/auth/context";
import { allowed } from "@/lib/auth/context";
import { moneyInput } from "@/lib/format";
import { offered, type Option } from "@/lib/modules/registry";
import type { LeadFilter } from "@/lib/sales/leads";
import { CustomerPicker } from "./customer-form";
import { Field, Form as ActionForm, Select, Submit, TextArea } from "./form";
import { PageTitle, Tabs, Tag } from "./shell";
import { peopleOptions } from "./record";
import type { Action } from "@/lib/action";

const STATUS = { open: ["quiet", "Open"], won: ["good", "Won"], lost: ["bad", "Lost"] } as const;
export const LeadStatusTag = ({ status }: { status: LeadStatus }) => <Tag tone={STATUS[status][0]}>{STATUS[status][1]}</Tag>;

export function LeadsHeader({ m, view }: { m: Member; view: "open" | "won" | "lost" | "report" }) {
  return (
    <>
      <PageTitle title="Leads" action={allowed(m, "leads.edit") && m.status === "active" && <Link href="/leads/new" className="btn-primary">Add lead</Link>} />
      <Tabs label="Lead views" items={[
        { href: "/leads", label: "Pipeline", current: view === "open" }, { href: "/leads?view=won", label: "Won", current: view === "won" },
        { href: "/leads?view=lost", label: "Lost", current: view === "lost" }, { href: "/leads/report", label: "Report", current: view === "report" },
      ]} />
    </>
  );
}

type People = { userId: string; name: string }[];
export function LeadFilters({ view, f, people, sources }: { view: string; f: LeadFilter; people: People; sources: Option[] }) {
  return (
    <Form action="/leads" role="search" className="mb-6 flex flex-wrap gap-2">
      {view !== "open" && <input type="hidden" name="view" value={view} />}
      <input type="search" name="q" defaultValue={f.q} aria-label="Search leads" placeholder="Name, phone, email or need" className="input min-w-52 flex-1 md:max-w-xs" />
      <select name="assigned" defaultValue={f.assignedTo ?? ""} aria-label="Assigned to" className="input w-auto max-w-48"><option value="">Assigned to anyone</option><option value="none">Nobody assigned</option>{people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}</select>
      <select name="source" defaultValue={f.source ?? ""} aria-label="Source" className="input w-auto max-w-44"><option value="">Any source</option>{sources.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</select>
      <button className="btn-plain">Search</button>
    </Form>
  );
}

type Values = {
  name: string; email: string | null; phone: string | null; address: string | null; summary: string | null; details: string | null; source: string; valueCents: number | null; currency: string;
  assignedTo: string | null; assignee: string | null; customer: { id: string; name: string } | null; referrer: { id: string; name: string } | null;
};

export function LeadForm({ action, values, customer, stages, sources, people, currency, me, save, cancelHref }: {
  action: Action; values?: Values; customer?: { id: string; name: string; email: string | null; phone: string | null } | null;
  stages?: Option[]; sources: Option[]; people: People; currency: string; me: string; save: string; cancelHref: string;
}) {
  const choices = sources.filter((s) => !s.retired || s.key === values?.source);
  return (
    <ActionForm action={action} className="max-w-2xl space-y-5">
      <div className="grid gap-5 sm:grid-cols-2">
        {customer
          ? <div className="sm:col-span-2"><input type="hidden" name="customerId" value={customer.id} /><p className="text-soft">For existing customer <Link className="link" href={`/customers/${customer.id}`}>{customer.name}</Link></p></div>
          : null}
        <Field label="Name" name="name" required maxLength={160} defaultValue={values?.name ?? customer?.name} autoComplete="off" />
        <Field label="What they need" name="summary" maxLength={160} defaultValue={values?.summary ?? ""} placeholder="Roof replacement" />
        <Field label="Phone" name="phone" type="tel" maxLength={40} defaultValue={values?.phone ?? customer?.phone ?? ""} autoComplete="off" />
        <Field label="Email" name="email" type="email" defaultValue={values?.email ?? customer?.email ?? ""} autoComplete="off" />
        <div className="sm:col-span-2"><Field label="Address" name="address" maxLength={400} defaultValue={values?.address ?? ""} autoComplete="off" /></div>
        <div className="sm:col-span-2"><TextArea label="Details" name="details" maxLength={5000} rows={4} defaultValue={values?.details ?? ""} /></div>
        <Field label={`Estimated value (${values?.currency ?? currency})`} name="value" inputMode="decimal" defaultValue={moneyInput(values?.valueCents ?? null)} placeholder="1,250" />
        <Select label="Assigned to" name="assignedTo" defaultValue={values ? (values.assignedTo ?? "") : me} options={peopleOptions(people, "Nobody yet", values && { id: values.assignedTo, name: values.assignee })} />
        <Select label="Source" name="source" required defaultValue={values?.source ?? ""} options={[...(values ? [] : [["", "Choose one"] as const]), ...choices.map((s) => [s.key, s.name] as const)]} />
        {stages && <Select label="Stage" name="stage" options={offered(stages).map((s) => [s.key, s.name] as const)} />}
        {!customer && <div className="sm:col-span-2"><CustomerPicker label="Existing customer" name="customerId" hint="Only if they already have a customer record." initial={values?.customer} /></div>}
        <div className="sm:col-span-2"><CustomerPicker label="Referred by" name="referredById" hint="Leave empty if nobody did." initial={values?.referrer} /></div>
      </div>
      <div className="flex items-center gap-5"><Submit>{save}</Submit><Link href={cancelHref} className="link">Cancel</Link></div>
    </ActionForm>
  );
}
