import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ConfirmForm, Field, Form, Submit } from "@/components/form";
import { calendarDay, day, PageTitle, Section, when } from "@/components/shell";
import { requirePlatform } from "@/lib/auth/context";
import { tenantUrl } from "@/lib/auth/service";
import { describeEvent } from "@/lib/describe";
import { getTenant, INDUSTRIES } from "@/lib/platform/service";
import { changeStatus, sendOwnerInvite } from "../actions";
import { StatusTag } from "../status";

export default async function TenantPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePlatform();
  const { id } = await params;
  const data = z.uuid().safeParse(id).success ? await getTenant(id) : null;
  if (!data) notFound();
  const { tenant: t, settings, owners, pending, activity } = data;
  const url = await tenantUrl(t.id);
  const admin = actor.role === "admin";
  return (
    <>
      <p className="mb-4"><Link href="/console" className="link">All workspaces</Link></p>
      <PageTitle title={t.legalName} action={<StatusTag status={t.status} />}>{INDUSTRIES[t.industry as keyof typeof INDUSTRIES] ?? t.industry}, created {day(t.createdAt)}</PageTitle>
      <Section title="Access">
        {t.status === "draft" && <p className="mb-4">This is a draft. Opening it lets the people you invite sign in.</p>}
        {t.status === "active" && <p className="mb-4">Open at <a href={url} className="link break-all">{url}</a></p>}
        {t.status === "suspended" && <p className="mb-4">Read-only since {day(t.statusChangedAt)}, notice given {t.statusNoticeOn && calendarDay(t.statusNoticeOn)}. Reason: {t.statusReason}</p>}
        {!admin ? <p className="text-sm text-soft">An agency administrator can change this.</p>
          : t.status === "draft" ? <ConfirmForm action={changeStatus.bind(null, t.id, "active")} trigger="Approve and open" title={`Open ${settings.displayName}?`} body="This makes it a live customer workspace. You can then invite its owner." confirm="Approve and open" />
          : t.status === "suspended" ? <ConfirmForm action={changeStatus.bind(null, t.id, "active")} trigger="Restore full access" title="Restore full access?" body="Their team can make changes again right away." confirm="Restore access" />
          : t.status === "active" ? (
            <ConfirmForm danger action={changeStatus.bind(null, t.id, "suspended")} trigger="Make read-only" title={`Make ${settings.displayName} read-only?`} body="Their team can still sign in and see everything, but can't change anything. Nothing is deleted. Check the agreement's notice period first." confirm="Make read-only">
              <Field label="Reason (the customer sees this)" name="reason" required maxLength={300} />
              <Field label="Date you gave notice" name="noticeOn" type="date" required />
            </ConfirmForm>
          ) : null}
      </Section>
      <Section title="Owner" hint="The customer's own administrator. They invite the rest of their team.">
        {owners.map((o) => <p key={o.email} className="mb-2"><span className="font-semibold">{o.name}</span> <span className="text-soft">{o.email}</span></p>)}
        {pending.map((p) => <p key={p.email} className="mb-2">{p.email} <span className="text-soft">invited, expires {day(p.expiresAt)}</span></p>)}
        {t.status === "active" ? (
          <Form action={sendOwnerInvite.bind(null, t.id)} className="mt-4 max-w-md space-y-4">
            <Field label="Invite an owner" name="email" type="email" required placeholder="Email" />
            <Submit className="btn-plain">Create invitation</Submit>
          </Form>
        ) : t.status === "draft" && <p className="text-soft">Open the workspace first.</p>}
      </Section>
      <Section title="Agency activity" hint="The customer sees these in their own activity log too.">
        <ul className="-mt-3">
          {activity.map((e) => <li key={e.id} className="border-b border-line py-3"><p><span className="font-semibold">{e.who ?? "Former staff"}</span> {describeEvent(e.action, e.details)}</p><p className="text-sm text-soft">{when(e.at)}</p></li>)}
        </ul>
      </Section>
    </>
  );
}
