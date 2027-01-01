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

type Nav = { href: string; label: string; icon: "customers" | "leads"; permission: Permission };
type Manifest = { name: string; description: string; requires: readonly ModuleKey[]; core?: true; permissions: readonly Permission[]; nav: readonly Nav[] };
export type ModuleKey = "customers" | "sales";

export const MODULES: Record<ModuleKey, Manifest> = {
  customers: {
    name: "Customers",
    description: "Customer records, notes, contact history and files. Every other feature builds on it, so it is always on.",
    requires: [],
    core: true,
    permissions: ["customers.view", "customers.edit", "customers.merge", "customers.delete"],
    nav: [{ href: "/customers", label: "Customers", icon: "customers", permission: "customers.view" }],
  },
  sales: {
    name: "Leads and sales pipeline",
    description: "Leads, pipeline stages, website forms and conversion reports.",
    requires: ["customers"],
    permissions: ["leads.view", "leads.edit", "leads.delete"],
    nav: [{ href: "/leads", label: "Leads", icon: "leads", permission: "leads.view" }],
  },
};
export const MODULE_KEYS = Object.keys(MODULES) as ModuleKey[];

const moduleConfig = <S extends z.ZodType>(settings: S, defaults: z.input<S>) =>
  z.object({ enabled: z.boolean(), settings }).prefault({ enabled: false, settings: defaults } as never);

export const Config = z
  .object({ modules: z.object({ customers: moduleConfig(CustomersSettings, {}), sales: moduleConfig(SalesSettings, salesDefaults) }) })
  .superRefine((c, ctx) => {
    for (const k of MODULE_KEYS) {
      if (MODULES[k].core && !c.modules[k].enabled) ctx.addIssue({ code: "custom", message: `${MODULES[k].name} can't be turned off.` });
      for (const need of MODULES[k].requires) {
        if (c.modules[k].enabled && !c.modules[need].enabled) ctx.addIssue({ code: "custom", message: `${MODULES[k].name} needs ${MODULES[need].name} turned on.` });
      }
    }
  });
export type Config = z.infer<typeof Config>;

export const defaultConfig = (): Config => ({ modules: { customers: { enabled: true, settings: {} }, sales: { enabled: true, settings: structuredClone(salesDefaults) } } });

/** The only ways a configuration can change. People, templates and the AI assistant all go through these. */
export const ConfigChange = z.discriminatedUnion("op", [
  z.object({ op: z.literal("enable_module"), module: z.enum(MODULE_KEYS), enabled: z.boolean() }),
  z.object({ op: z.literal("set_settings"), module: z.literal("sales"), settings: SalesSettings }),
]);
export type ConfigChange = z.infer<typeof ConfigChange>;

export function applyChanges(config: Config, changes: ConfigChange[]): Config {
  const next = structuredClone(config);
  for (const c of changes) {
    if (c.op === "enable_module") next.modules[c.module].enabled = c.enabled;
    else next.modules[c.module].settings = c.settings;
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
