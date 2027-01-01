import type { Metadata } from "next";
import Link from "next/link";
import { CircleCheck, Circle } from "lucide-react";
import { FollowUpRow } from "@/components/record";
import { day, PageTitle } from "@/components/shell";
import { allowed, readerOf, requireMember } from "@/lib/auth/context";
import { myFollowUps } from "@/lib/customers/timeline";
import { todayIn } from "@/lib/format";
import { can, ROLE_INFO } from "@/lib/permissions";
import { listOpenInvitations, listTeam } from "@/lib/workspace/team";

export const metadata: Metadata = { title: "Home" };

export default async function HomePage() {
  const m = await requireMember();
  const first = m.session.name.split(" ")[0];
  const manages = can(m.role, "settings.manage");
  const [team, invited] = manages ? await Promise.all([listTeam(readerOf(m)), listOpenInvitations(readerOf(m))]) : [[], []];
  const today = todayIn(m.settings.timezone);
  const due = allowed(m, "customers.view") ? await myFollowUps(readerOf(m), today) : null;
  const active = team.filter((t) => t.status === "active").length;
  const steps = [
    ...(manages
      ? [
          { done: !!m.logo, label: "Add your logo", detail: "It appears here and on your team's sign-in page.", href: "/settings" },
          { done: !!(m.settings.supportEmail || m.settings.supportPhone), label: "Add your contact details", detail: "How people reach your business.", href: "/settings" },
          { done: active > 1 || invited.length > 0, label: "Invite your team", detail: active > 1 ? `${active} people have joined.` : invited.length ? `${invited.length} waiting to accept.` : "Give each person their own sign-in.", href: "/team" },
        ]
      : []),
    { done: m.session.hasMfa, label: "Turn on two-step sign-in", detail: "Protects your account if your password is stolen.", href: "/account" },
  ];
  const left = steps.filter((s) => !s.done).length;
  return (
    <>
      <PageTitle title={`Hello, ${first}`} />
      {due && (
        <section className="mb-10">
          <h2 className="mb-2 font-semibold">Follow-ups due</h2>
          {due.length ? <ul className="border-y border-line py-2">{due.map((f) => <FollowUpRow key={f.id} f={f} today={today} editable={m.status === "active"} showSubject />)}</ul> : <p className="text-soft">Nothing due today. Follow-ups you plan on a customer or lead show up here on the day.</p>}
        </section>
      )}
      <h2 className="mb-3 font-semibold">{left ? `${left === 1 ? "One thing" : `${left} things`} left to set up` : "Everything is set up"}</h2>
      <ul className="border-t border-line">
        {steps.map((s) => (
          <li key={s.label} className="flex items-start gap-3 border-b border-line py-4">
            {s.done ? <CircleCheck className="mt-0.5 shrink-0 text-good" size={20} aria-label="Done" /> : <Circle className="mt-0.5 shrink-0 text-field" size={20} aria-label="To do" />}
            <div>
              {s.done ? <p className="font-semibold text-soft">{s.label}</p> : <Link href={s.href} className="link">{s.label}</Link>}
              <p className="text-sm text-soft">{s.detail}</p>
            </div>
          </li>
        ))}
      </ul>
      <dl className="mt-10 grid gap-x-10 gap-y-5 sm:grid-cols-3">
        <div><dt className="text-sm text-soft">Business</dt><dd className="font-semibold">{m.legalName}</dd></div>
        <div><dt className="text-sm text-soft">Your role</dt><dd className="font-semibold">{ROLE_INFO[m.role].label}</dd></div>
        {manages && <div><dt className="text-sm text-soft">Time zone</dt><dd className="font-semibold">{m.settings.timezone.replaceAll("_", " ")}, {day(new Date(), m.settings.timezone)}</dd></div>}
      </dl>
    </>
  );
}
