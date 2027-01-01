import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ConfirmForm, CopyText, Field, Select } from "@/components/form";
import { peopleOptions } from "@/components/record";
import { SettingsHeader } from "@/components/settings";
import { Tag } from "@/components/shell";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { tenantUrl } from "@/lib/auth/service";
import { labelOf } from "@/lib/modules/registry";
import { listForms } from "@/lib/sales/forms";
import { listAssignable } from "@/lib/workspace/people";
import { saveLeadForm, switchLeadForm } from "../../actions";

export const metadata: Metadata = { title: "Website forms" };
type LeadForm = Awaited<ReturnType<typeof listForms>>[number];

const attr = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

export default async function FormsPage() {
  const m = await requirePage("config.manage");
  if (!allowed(m, "leads.view")) notFound();
  const actor = readerOf(m);
  const [forms, people, origin] = await Promise.all([listForms(actor), listAssignable(actor, "leads.view"), tenantUrl(m.tenantId)]);
  const { sources } = m.config.modules.sales.settings;
  const edit = m.status === "active";
  const fields = (f?: LeadForm) => (
    <>
      <Field label="Name" name="name" required maxLength={80} defaultValue={f?.name} placeholder="Contact page" hint="Only your team sees this." />
      <Field label="Heading" name="heading" required maxLength={120} defaultValue={f?.heading ?? "Request a quote"} hint="Shown to visitors at the top of the form." />
      <Select label="Count leads as" name="source" defaultValue={f?.source} options={sources.filter((s) => !s.retired || s.key === f?.source).map((s) => [s.key, s.name] as const)} />
      <Select label="Assign leads to" name="assignedTo" defaultValue={f?.assignedTo ?? ""} options={peopleOptions(people, "Nobody yet", f && { id: f.assignedTo, name: f.assignee })} />
    </>
  );
  return (
    <>
      <SettingsHeader m={m} current="/settings/forms" />
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <p className="max-w-prose text-soft">A form collects requests from your website and puts each one in the first stage of your pipeline.</p>
        {edit && <ConfirmForm primary action={saveLeadForm.bind(null, null)} trigger="Create form" title="Create a form" confirm="Create form" cancel="Cancel">{fields()}</ConfirmForm>}
      </div>
      <ul className="border-t border-line">
        {forms.map((f) => {
          const url = `${origin}/f/${f.key}`;
          return (
            <li key={f.id} className="border-b border-line py-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold">{f.name} {!f.enabled && <Tag tone="quiet">Off</Tag>}</h2>
                  <p className="text-sm text-soft">{f.leads} {f.leads === 1 ? "lead" : "leads"} so far, counted as {labelOf(sources, f.source)}, {f.assignee ? `assigned to ${f.assignee}` : "assigned to nobody"}</p>
                </div>
                {edit && (
                  <div className="flex gap-2">
                    <ConfirmForm small action={saveLeadForm.bind(null, f.id)} trigger="Edit" title={`Edit ${f.name}`} confirm="Save" cancel="Cancel">{fields(f)}</ConfirmForm>
                    <ConfirmForm small action={switchLeadForm.bind(null, f.id, !f.enabled)} trigger={f.enabled ? "Turn off" : "Turn on"} title={f.enabled ? `Turn off ${f.name}?` : `Turn on ${f.name}?`} body={f.enabled ? "Visitors are told it isn't taking requests. Leads it already collected stay." : "It starts accepting requests at the same address."} confirm={f.enabled ? "Turn off" : "Turn on"} cancel="Cancel" />
                  </div>
                )}
              </div>
              {f.enabled && (
                <div className="mt-4 max-w-2xl space-y-3">
                  <div><p className="mb-1 text-sm text-soft">Link to share, or to use behind a button</p><CopyText label={`Link to ${f.name}`} text={url} /></div>
                  <div><p className="mb-1 text-sm text-soft">Code to show the form on your website</p><CopyText label={`Website code for ${f.name}`} text={`<iframe src="${url}" title="${attr(f.heading)}" style="width:100%;height:720px;border:0"></iframe>`} /></div>
                  <details>
                    <summary className="cursor-pointer text-sm text-soft">For developers: send leads from another system</summary>
                    <div className="mt-2 space-y-2 text-sm text-soft">
                      <p>POST JSON or form fields to this address. Send name and an email or phone; address and details are optional. Anyone with the address can send leads and nothing else.</p>
                      <CopyText label={`Address for other systems, ${f.name}`} text={`${origin}/api/forms/${f.key}`} />
                    </div>
                  </details>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!forms.length && <p className="py-6 text-soft">No forms yet.</p>}
    </>
  );
}
