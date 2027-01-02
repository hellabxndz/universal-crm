import { z } from "zod";
import type { Permission } from "@/lib/permissions";

/**
 * The feature areas a workspace can have, and the shape of each one's settings. A workspace's
 * configuration document is validated against this file before it is stored and again when it is read.
 *
 * Adding a module: add a manifest and its line in `Config`. Documents written before the module existed
 * read it as switched off, with its default settings.
 */

const key = z.string().regex(/^[a-z0-9_]{1,60}$/, "That list has an invalid entry. Reload the page.");
const option = (what: string, max: number) => z.object({ key, name: z.string().trim().min(1, `Give every ${what} a name.`).max(max, `Use a shorter ${what} name.`) });
const distinct = <T extends { key: string; name: string }>(what: string) => (list: T[], ctx: z.core.$RefinementCtx) => {
  for (const by of [(x: T) => x.key, (x: T) => x.name.toLowerCase()]) {
    if (new Set(list.map(by)).size < list.length) return ctx.addIssue({ code: "custom", message: `Two ${what} have the same name.` });
  }
};

// Retired options are no longer offered, but records that used them keep their label.
const retirable = (one: string, many: string, max: number) =>
  z.array(option(one, 60).extend({ retired: z.boolean().optional() })).max(200)
    .superRefine(distinct(many))
    .refine((l) => l.some((o) => !o.retired), `Keep at least one ${one}.`)
    .refine((l) => l.filter((o) => !o.retired).length <= max, `Use at most ${max} ${many}.`);

const CustomersSettings = z.object({});
const SalesSettings = z.object({
  stages: z.array(option("stage", 40)).min(1, "Keep at least one stage.").max(12, "Use at most 12 stages.").superRefine(distinct("stages")),
  sources: retirable("source", "sources", 30),
  lostReasons: retirable("lost reason", "lost reasons", 30),
});

const JobsSettings = z.object({
  checklists: z.array(option("checklist", 60).extend({ items: z.array(z.string().trim().min(1).max(200, "Use shorter checklist steps, up to 200 characters.")).min(1, "Give every checklist at least one step.").max(50, "Use at most 50 steps in a checklist.") }))
    .max(50, "Use at most 50 checklists.").superRefine(distinct("checklists")),
});
export type JobsSettings = z.infer<typeof JobsSettings>;

const days = (what: string, max: number) => z.number(`Enter ${what}.`).int(`Enter ${what} as a whole number.`).min(0, `Enter ${what}.`).max(max, `Use at most ${max} days.`);
const words = (what: string, max: number) => z.string().trim().max(max, `Shorten ${what}.`);
const BillingSettings = z.object({
  // Thousandths of a percent, so 8.875% is exact.
  taxRates: z.array(option("tax", 60).extend({ rate: z.number().int().min(0).max(100_000, "A tax rate can't be over 100%.") })).max(30, "Use at most 30 tax rates.").superRefine(distinct("taxes")),
  defaultTax: z.string().nullable(),
  estimateDays: days("how long estimates are valid", 365),
  invoiceDays: days("when invoices are due", 365),
  estimateTerms: words("the estimate terms", 10_000),
  invoiceTerms: words("the invoice terms", 10_000),
  letterhead: words("the letterhead", 400),
  paymentInstructions: words("the payment instructions", 1000),
}).refine((b) => b.defaultTax === null || b.taxRates.some((t) => t.key === b.defaultTax), "Choose the usual tax from your list.");
export type BillingSettings = z.infer<typeof BillingSettings>;

export const PortalSettings = z.object({
  welcome: words("the welcome message", 1000),
  // Visits customers can book themselves. None means they can only ask.
  visitTypes: z.array(option("visit", 80).extend({ minutes: z.number("Choose how long each visit takes.").int().min(15, "Visits take at least 15 minutes.").max(480, "Visits take at most 8 hours.") })).max(20, "Use at most 20 kinds of visit.").superRefine(distinct("visits")),
  noticeHours: z.number("Enter how much notice you need.").int("Enter the notice as a whole number of hours.").min(0, "Enter how much notice you need.").max(336, "Use at most 336 hours of notice."),
  daysAhead: days("how far ahead customers can book", 180).min(1, "Enter how far ahead customers can book."),
});
export type PortalSettings = z.infer<typeof PortalSettings>;

export type SalesSettings = z.infer<typeof SalesSettings>;
export type Option = { key: string; name: string; retired?: boolean };

/** Turns "Site visit booked" into "site_visit_booked", avoiding keys already taken. */
export function keyFor(name: string, taken: Iterable<string>) {
  const used = new Set(taken);
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 50) || "option";
  let k = base;
  for (let i = 2; used.has(k); i++) k = `${base}_${i}`;
  return k;
}
const options = (...names: string[]): Option[] => names.map((name) => ({ key: keyFor(name, []), name }));

const salesDefaults: SalesSettings = {
  stages: options("New", "Contacted", "Qualified", "Estimate sent", "Negotiating"),
  sources: options("Website", "Referral", "Phone call", "Walk-in", "Social media", "Advertising", "Other"),
  lostReasons: options("Price", "Chose a competitor", "No response", "Bad timing", "Outside our area or services", "Other"),
};

const jobsDefaults: JobsSettings = { checklists: [] };
export const portalDefaults: PortalSettings = { welcome: "", visitTypes: [], noticeHours: 24, daysAhead: 30 };
const billingDefaults: BillingSettings = { taxRates: [], defaultTax: null, estimateDays: 30, invoiceDays: 14, estimateTerms: "", invoiceTerms: "", letterhead: "", paymentInstructions: "" };

type Nav = { href: string; label: string; icon: "customers" | "leads" | "schedule" | "jobs" | "estimates" | "invoices" | "inbox" | "tasks" | "hours"; permission: Permission };
type Manifest = { name: string; description: string; requires: readonly ModuleKey[]; core?: true; permissions: readonly Permission[]; nav: readonly Nav[] };
export type ModuleKey = "customers" | "portal" | "sales" | "jobs" | "billing" | "staff";

export const MODULES: Record<ModuleKey, Manifest> = {
  customers: {
    name: "Customers",
    description: "Customer records, notes, contact history and files. Every other feature builds on it, so it is always on.",
    requires: [],
    core: true,
    permissions: ["customers.view", "customers.edit", "customers.merge", "customers.delete"],
    nav: [{ href: "/customers", label: "Customers", icon: "customers", permission: "customers.view" }],
  },
  portal: {
    name: "Customer portal",
    description: "Your customers sign in to ask for work, book visits, approve, sign, pay, follow their jobs and message you.",
    requires: ["customers"],
    permissions: ["portal.use", "agreements.send"],
    nav: [{ href: "/inbox", label: "Inbox", icon: "inbox", permission: "portal.use" }],
  },
  sales: {
    name: "Leads and sales pipeline",
    description: "Leads, pipeline stages, website forms and conversion reports.",
    requires: ["customers"],
    permissions: ["leads.view", "leads.edit", "leads.delete"],
    nav: [{ href: "/leads", label: "Leads", icon: "leads", permission: "leads.view" }],
  },
  jobs: {
    name: "Scheduling and jobs",
    description: "Calendar, work orders, technician assignment, checklists, photos, time and sign-off.",
    requires: ["customers"],
    permissions: ["jobs.view", "jobs.work", "jobs.edit", "jobs.supervise"],
    nav: [{ href: "/schedule", label: "Schedule", icon: "schedule", permission: "jobs.view" }, { href: "/jobs", label: "Jobs", icon: "jobs", permission: "jobs.view" }],
  },
  billing: {
    name: "Estimates and invoices",
    description: "Services and prices, estimates customers approve online, invoices, payments and money reports.",
    requires: ["customers"],
    permissions: ["estimates.view", "estimates.edit", "invoices.view", "invoices.edit", "payments.record", "payments.refund", "payments.connect", "catalog.manage", "finance.view"],
    nav: [{ href: "/estimates", label: "Estimates", icon: "estimates", permission: "estimates.view" }, { href: "/invoices", label: "Invoices", icon: "invoices", permission: "invoices.view" }],
  },
  staff: {
    name: "Team hours and tasks",
    description: "Working hours, time off, tasks, handing work over and performance.",
    requires: ["customers"],
    permissions: ["staff.own", "staff.manage"],
    nav: [{ href: "/tasks", label: "Tasks", icon: "tasks", permission: "staff.own" }, { href: "/hours", label: "Your hours", icon: "hours", permission: "staff.own" }],
  },
};
export const MODULE_KEYS = Object.keys(MODULES) as ModuleKey[];

const moduleConfig = <S extends z.ZodType>(settings: S, defaults: z.input<S>) =>
  z.object({ enabled: z.boolean(), settings }).prefault({ enabled: false, settings: defaults } as never);

export const Config = z
  .object({ modules: z.object({ customers: moduleConfig(CustomersSettings, {}), sales: moduleConfig(SalesSettings, salesDefaults), jobs: moduleConfig(JobsSettings, jobsDefaults), billing: moduleConfig(BillingSettings, billingDefaults), staff: moduleConfig(z.object({}), {}), portal: moduleConfig(PortalSettings, portalDefaults) }) })
  .superRefine((c, ctx) => {
    for (const k of MODULE_KEYS) {
      if (MODULES[k].core && !c.modules[k].enabled) ctx.addIssue({ code: "custom", message: `${MODULES[k].name} can't be turned off.` });
      for (const need of MODULES[k].requires) {
        if (c.modules[k].enabled && !c.modules[need].enabled) ctx.addIssue({ code: "custom", message: `${MODULES[k].name} needs ${MODULES[need].name} turned on.` });
      }
    }
  });
export type Config = z.infer<typeof Config>;

export const defaultConfig = (): Config => ({
  modules: {
    customers: { enabled: true, settings: {} }, sales: { enabled: true, settings: structuredClone(salesDefaults) },
    jobs: { enabled: true, settings: structuredClone(jobsDefaults) }, billing: { enabled: true, settings: structuredClone(billingDefaults) },
    staff: { enabled: true, settings: {} }, portal: { enabled: true, settings: structuredClone(portalDefaults) },
  },
});

/** The only ways a configuration can change. People, templates and the AI assistant all go through these. */
export const ConfigChange = z.union([
  z.object({ op: z.literal("enable_module"), module: z.enum(MODULE_KEYS), enabled: z.boolean() }),
  z.object({ op: z.literal("set_settings"), module: z.literal("sales"), settings: SalesSettings }),
  z.object({ op: z.literal("set_settings"), module: z.literal("jobs"), settings: JobsSettings }),
  z.object({ op: z.literal("set_settings"), module: z.literal("billing"), settings: BillingSettings }),
  z.object({ op: z.literal("set_settings"), module: z.literal("portal"), settings: PortalSettings }),
]);
export type ConfigChange = z.infer<typeof ConfigChange>;

export function applyChanges(config: Config, changes: ConfigChange[]): Config {
  const next = structuredClone(config);
  for (const c of changes) {
    if (c.op === "enable_module") next.modules[c.module].enabled = c.enabled;
    else Object.assign(next.modules[c.module], { settings: c.settings });
  }
  return Config.parse(next);
}

export const moduleOf = (p: Permission): ModuleKey | undefined => MODULE_KEYS.find((k) => MODULES[k].permissions.includes(p));
export const moduleOn = (config: Config, p: Permission) => {
  const m = moduleOf(p);
  return !m || config.modules[m].enabled;
};
/** The label a record was saved with, even if the option has since been removed. */
export const labelOf = (list: readonly Option[], k: string) => list.find((o) => o.key === k)?.name ?? k.replaceAll("_", " ");
export const offered = (list: readonly Option[]) => list.filter((o) => !o.retired);
