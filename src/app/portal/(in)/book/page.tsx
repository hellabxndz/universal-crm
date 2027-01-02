import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { TimePicker } from "@/components/portal";
import { PageTitle } from "@/components/shell";
import { visitDay } from "@/components/work";
import { clock, duration, todayIn } from "@/lib/format";
import { requirePortal } from "@/lib/portal/context";
import { openTimes } from "@/lib/portal/customer";

export const metadata: Metadata = { title: "Book a visit" };

export default async function BookPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { hash, me } = await requirePortal("jobs");
  const types = me.staff ? me.settings.visitTypes : [];
  if (!types.length) notFound();
  if (!me.writable) redirect("/portal");
  const asked = (await searchParams).type;
  const type = types.find((t) => t.key === asked) ?? (types.length === 1 ? types[0] : undefined);
  if (!type) return (
    <>
      <PageTitle title="Book a visit">What is it for?</PageTitle>
      <ul className="max-w-xl divide-y divide-line rounded-lg border border-line">{types.map((t) => <li key={t.key}><Link href={`/portal/book?type=${encodeURIComponent(t.key)}`} className="flex justify-between gap-4 px-4 py-4 hover:bg-wash"><span className="font-semibold">{t.name}</span><span className="text-soft">{duration(t.minutes)}</span></Link></li>)}</ul>
    </>
  );
  const { times, timezone } = await openTimes(hash, type.key);
  const days = new Map<string, { key: string; label: string; times: { at: string; label: string }[] }>();
  for (const t of times) {
    const key = todayIn(timezone, t);
    if (!days.has(key)) days.set(key, { key, label: visitDay(t, timezone), times: [] });
    days.get(key)!.times.push({ at: t.toISOString(), label: clock(t, timezone) });
  }
  return (
    <>
      <PageTitle title={type.name}>{`Takes ${duration(type.minutes)}.`}{types.length > 1 && <> <Link href="/portal/book" className="link">Choose something else</Link></>}</PageTitle>
      {days.size ? <TimePicker type={type.key} days={[...days.values()]} zone={new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "long" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")!.value} />
        : <p>No times are free in the next {me.settings.daysAhead} days. <Link href="/portal/request" className="link">Send a request instead</Link> and we&apos;ll find one.</p>}
    </>
  );
}
