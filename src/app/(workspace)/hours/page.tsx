import type { Metadata } from "next";
import { requestTimeOff } from "../team/people-actions";
import { ConfirmForm } from "@/components/form";
import { Numbers, TimeOffFields, TimeOffRow, WeekView } from "@/components/people";
import { PageTitle, Section } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { plusDays, todayIn } from "@/lib/format";
import { getPerson, timeOffOf } from "@/lib/people/hours";
import { performance } from "@/lib/people/performance";

export const metadata: Metadata = { title: "Your hours" };

export default async function HoursPage() {
  const m = await requirePage("staff.own");
  const actor = readerOf(m);
  const today = todayIn(m.settings.timezone);
  const [me, off, [numbers]] = await Promise.all([getPerson(actor, actor.userId), timeOffOf(actor, actor.userId), performance(actor, plusDays(today, -29), today, actor.userId)]);
  const edit = m.status === "active";
  return (
    <>
      <PageTitle title="Your hours" action={edit && <ConfirmForm primary action={requestTimeOff.bind(null, null)} trigger={m.role === "owner" ? "Add time off" : "Ask for time off"} title={m.role === "owner" ? "Add time off" : "Ask for time off"} body={m.role === "owner" ? undefined : "A manager approves it. Until then you can still be booked."} confirm={m.role === "owner" ? "Add" : "Send"} cancel="Cancel"><TimeOffFields today={plusDays(today, 1)} /></ConfirmForm>} />
      <Section title="Your usual week" hint={m.role === "owner" || m.role === "admin" || m.role === "manager" ? "Change it on your own page under Team." : "A manager sets this. Ask them if it's wrong."}>{me?.week.length ? <WeekView week={me.week} /> : <p className="text-soft">Not set yet.</p>}</Section>
      <Section title="Time off">{off.length ? <ul className="-mt-3 divide-y divide-line">{off.map((t) => <TimeOffRow key={t.id} t={t} cancel={edit} />)}</ul> : <p className="text-soft">None asked for.</p>}</Section>
      {numbers && <Section title="Your last 30 days"><Numbers p={numbers} m={m} /></Section>}
    </>
  );
}
