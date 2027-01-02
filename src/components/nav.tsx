"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { BookUser, Building2, CalendarDays, CalendarClock, CircleUserRound, ClipboardList, FileText, House, Inbox, ListTodo, Menu, Receipt, ScrollText, Settings, SquareKanban, UsersRound, X } from "lucide-react";

const ICONS = { home: House, customers: BookUser, leads: SquareKanban, schedule: CalendarDays, jobs: ClipboardList, estimates: FileText, invoices: Receipt, inbox: Inbox, tasks: ListTodo, hours: CalendarClock, team: UsersRound, activity: ScrollText, settings: Settings, account: CircleUserRound, workspaces: Building2 };
export type NavItem = { href: string; label: string; icon: keyof typeof ICONS };

export function Nav({ items, brand, footer }: { items: NavItem[]; brand: React.ReactNode; footer: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col border-line bg-wash print:hidden px-4 py-3 max-md:border-b md:sticky md:top-0 md:h-screen md:overflow-y-auto md:border-r md:py-6">
      <div className="flex items-center justify-between gap-3 md:px-2">
        {brand}
        <button type="button" className="btn-plain px-2.5 md:hidden" aria-expanded={open} aria-controls="nav" aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen(!open)}>
          {open ? <X size={18} aria-hidden /> : <Menu size={18} aria-hidden />}
        </button>
      </div>
      <div id="nav" className={`${open ? "flex" : "hidden"} flex-1 flex-col justify-between gap-8 pt-4 md:flex md:pt-8`}>
        <nav aria-label="Main">
          <ul className="space-y-0.5">
            {items.map(({ href, label, icon }) => {
              const Icon = ICONS[icon];
              const current = path === href || path.startsWith(`${href}/`);
              return (
                <li key={href}>
                  <Link href={href} onClick={() => setOpen(false)} aria-current={current ? "page" : undefined}
                    className={`flex h-10 items-center gap-3 rounded-md px-2 ${current ? "bg-white font-semibold text-brand-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-soft hover:bg-white hover:text-ink"}`}>
                    <Icon size={18} aria-hidden /> {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="md:px-2">{footer}</div>
      </div>
    </div>
  );
}
