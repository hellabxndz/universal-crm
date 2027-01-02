import type { Metadata } from "next";
import { TeamTabs, TimeOffRow } from "@/components/people";
import { PageTitle, Section } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { teamTimeOff } from "@/lib/people/hours";

export const metadata: Metadata = { title: "Time off" };

export default async function TimeOffPage() {
  const m = await requirePage("staff.manage");
  const { waiting, away } = await teamTimeOff(readerOf(m));
  const edit = m.status === "active";
  return (
    <>
      <PageTitle title="Team" />
      <TeamTabs m={m} current="/team/time-off" />
      <Section title="Waiting for an answer">{waiting.length ? <ul className="-mt-3 divide-y divide-line">{waiting.map((t) => <TimeOffRow key={t.id} t={t} showName decide={edit && (t.userId !== m.session.userId || m.role === "owner")} />)}</ul> : <p className="text-soft">No requests. People ask for time off under &quot;Your hours&quot;.</p>}</Section>
      <Section title="Away now and coming up" hint="To add time off for someone, open their page from the People tab.">{away.length ? <ul className="-mt-3 divide-y divide-line">{away.map((t) => <TimeOffRow key={t.id} t={t} showName cancel={edit} />)}</ul> : <p className="text-soft">Nobody has time off booked.</p>}</Section>
    </>
  );
}
