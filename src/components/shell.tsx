import Link from "next/link";
import { brandStyle, PLATFORM_COLOR, platformName } from "@/lib/brand";
import { allowed, type Member } from "@/lib/auth/context";
import { MODULES } from "@/lib/modules/registry";
import { can, ROLE_INFO } from "@/lib/permissions";
import { signOut } from "@/app/(auth)/actions";
import { Nav, type NavItem } from "./nav";

export function Mark({ name, logo, size = 32 }: { name: string; logo: string | null; size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element -- a small per-workspace image behind its own route
  if (logo) return <img src={`/brand/logo?v=${logo}`} alt="" style={{ height: size, maxWidth: size * 2 }} className="object-contain" />;
  return (
    <span aria-hidden style={{ width: size, height: size, fontSize: size * 0.45 }} className="grid shrink-0 place-items-center rounded-md bg-brand font-bold text-on-brand">
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

function Shell({ color, name, logo, items, person, detail, children }: { color: string; name: string; logo: string | null; items: NavItem[]; person: string; detail: string; children: React.ReactNode }) {
  return (
    <div style={brandStyle(color)} className="min-h-screen md:grid md:grid-cols-[15rem_1fr]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-white focus:p-3">Skip to content</a>
      <Nav
        items={items}
        brand={<span className="flex min-w-0 items-center gap-3"><Mark name={name} logo={logo} /><span className="truncate font-semibold">{name}</span></span>}
        footer={
          <div className="border-t border-line pt-4">
            <p className="truncate font-semibold">{person}</p>
            <p className="text-sm text-soft">{detail}</p>
            <form action={signOut}><button className="link mt-2 cursor-pointer text-sm">Sign out</button></form>
          </div>
        }
      />
      <main id="main" className="min-w-0 px-5 py-8 md:px-12 md:py-10"><div className="mx-auto max-w-4xl has-data-wide:max-w-[100rem] has-data-roomy:max-w-6xl">{children}</div></main>
    </div>
  );
}

export function WorkspaceShell({ member: m, children }: { member: Member; children: React.ReactNode }) {
  const items: NavItem[] = [
    { href: "/home", label: "Home", icon: "home" },
    ...Object.values(MODULES).flatMap((mod) => mod.nav).filter((n) => allowed(m, n.permission)),
    ...(can(m.role, "team.view") ? [{ href: "/team", label: "Team", icon: "team" } as const] : []),
    ...(can(m.role, "activity.view") ? [{ href: "/activity", label: "Activity", icon: "activity" } as const] : []),
    ...(can(m.role, "settings.manage") ? [{ href: "/settings", label: "Settings", icon: "settings" } as const] : []),
    { href: "/account", label: "Your account", icon: "account" },
  ];
  return (
    <Shell color={m.settings.brandColor} name={m.settings.displayName} logo={m.logo} items={items} person={m.session.name} detail={ROLE_INFO[m.role].label}>
      {m.status === "suspended" && (
        <div role="status" className="mb-8 rounded-md bg-warn-wash px-4 py-3 text-warn">
          <p className="font-semibold">This workspace is read-only</p>
          <p>You can still see everything, and nothing has been deleted. Reason given: {m.statusReason}</p>
        </div>
      )}
      {children}
    </Shell>
  );
}

export function ConsoleShell({ person, children }: { person: string; children: React.ReactNode }) {
  const items: NavItem[] = [
    { href: "/console", label: "Workspaces", icon: "workspaces" },
    { href: "/account", label: "Your account", icon: "account" },
  ];
  return <Shell color={PLATFORM_COLOR} name={platformName()} logo={null} items={items} person={person} detail="Agency console">{children}</Shell>;
}

export function PageTitle({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">{title}</h1>
        {children && <p className="mt-1 max-w-prose text-soft">{children}</p>}
      </div>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </header>
  );
}

/** A labelled group: explanation on the left, controls on the right, divided by a rule. */
export function Section({ title, hint, children }: { title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="grid gap-x-10 gap-y-4 border-t border-line py-8 md:grid-cols-[14rem_1fr] [nav+&]:border-t-0 [nav+&]:pt-2">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {hint && <p className="mt-1 text-sm text-soft">{hint}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

const TONE = { good: "bg-good-wash text-good", warn: "bg-warn-wash text-warn", quiet: "bg-wash text-soft", bad: "bg-bad-wash text-bad" };
export const Tag = ({ tone, children }: { tone: keyof typeof TONE; children: React.ReactNode }) => <span className={`inline-block rounded px-2 py-0.5 text-sm font-semibold whitespace-nowrap ${TONE[tone]}`}>{children}</span>;

export const when = (d: Date, timeZone?: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: timeZone ?? "UTC", timeZoneName: timeZone ? undefined : "short" }).format(d);
/** A calendar date from the database ("2027-01-31"), which has no time zone to convert. */
export const calendarDay = (d: string) => day(new Date(`${d}T00:00:00Z`), "UTC");
export const day = (d: Date, timeZone?: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone }).format(d);

/** Links between the views of one area. Each is a page of its own, so it can be bookmarked and shared. */
export function Tabs({ label, items }: { label: string; items: { href: string; label: string; current: boolean }[] }) {
  return (
    <nav aria-label={label} className="mb-6 flex gap-6 overflow-x-auto border-b border-line">
      {items.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.current ? "page" : undefined} className={`-mb-px border-b-2 pb-2.5 whitespace-nowrap ${t.current ? "border-brand-ink font-semibold text-brand-ink" : "border-transparent text-soft hover:text-ink"}`}>{t.label}</Link>
      ))}
    </nav>
  );
}

export function Pager({ page, size, total, href }: { page: number; size: number; total: number; href: (page: number) => string }) {
  if (total <= size) return null;
  return (
    <nav aria-label="Pages" className="mt-5 flex items-center justify-between gap-4 text-sm text-soft">
      <p>{(page - 1) * size + 1} to {Math.min(page * size, total)} of {total}</p>
      <div className="flex gap-5">
        {page > 1 && <Link className="link" href={href(page - 1)}>Previous</Link>}
        {page * size < total && <Link className="link" href={href(page + 1)}>Next</Link>}
      </div>
    </nav>
  );
}

/** Builds "/path?a=1", leaving out anything blank. */
export const withQuery = (path: string, q: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (v ? [[k, String(v)]] : []))).toString();
  return s ? `${path}?${s}` : path;
};
