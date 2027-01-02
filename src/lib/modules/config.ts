import "server-only";
import { and, desc, eq, notInArray, sql } from "drizzle-orm";
import { pgErrorCode, schema, UNIQUE_VIOLATION, withTenant, type Tx } from "@/db";
import { ForbiddenError, UserError } from "@/lib/errors";
import { can, type Permission } from "@/lib/permissions";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { applyChanges, Config, ConfigChange, defaultConfig, keyFor, moduleOf, moduleOn, MODULES, type BillingSettings, type PortalSettings, type ModuleKey, type Option } from "./registry";

const { configVersions, tenantSettings, leads, users } = schema;
const STALE = "Someone else changed the setup while you were editing. Reload the page and try again.";

/** A workspace created by an earlier release may have no version yet; it uses the defaults as version 0. */
export const readConfig = (document: unknown): Config => (document ? Config.parse(document) : defaultConfig());

export async function loadConfig(tx: Tx): Promise<{ version: number; config: Config }> {
  const [row] = await tx
    .select({ version: tenantSettings.configVersion, document: configVersions.document })
    .from(tenantSettings)
    .leftJoin(configVersions, and(eq(configVersions.tenantId, tenantSettings.tenantId), eq(configVersions.version, tenantSettings.configVersion)));
  if (!row) throw new ForbiddenError();
  return { version: row.version ?? 0, config: readConfig(row.document) };
}

/** How business logic starts: checks the role and that the feature is on, then opens the workspace. */
export async function inModule<T>(actor: Actor, permission: Permission, fn: (tx: Tx, config: Config) => Promise<T>): Promise<T> {
  if (!can(actor.role, permission)) throw new ForbiddenError();
  return withTenant(actor, async (tx) => {
    const { config } = await loadConfig(tx);
    if (!moduleOn(config, permission)) throw new UserError(`${MODULES[moduleOf(permission)!].name} is turned off for this workspace.`);
    return fn(tx, config);
  });
}

// Placing a lead in a stage and changing the stages exclude each other, so a lead can't land in a stage
// that is being removed. app.capture_lead takes the same lock. Take it before reading the configuration.
const lockKey = (tenantId: string) => sql`hashtextextended(${tenantId}::text, 2)`;
export const holdStages = (tx: Tx, tenantId: string) => tx.execute(sql`select pg_advisory_xact_lock_shared(${lockKey(tenantId)})`);

/** As inModule, for anything that puts a lead in a stage. */
export const inPipeline = <T>(actor: Actor, permission: Permission, fn: (tx: Tx, sales: Config["modules"]["sales"]["settings"]) => Promise<T>) =>
  inModule(actor, permission, async (tx) => {
    await holdStages(tx, actor.tenantId);
    return fn(tx, (await loadConfig(tx)).config.modules.sales.settings);
  });

async function strandedLeads(tx: Tx, next: Config) {
  const { stages } = next.modules.sales.settings;
  const [stuck] = await tx
    .select({ stage: leads.stage, n: sql<number>`count(*)::int` })
    .from(leads).where(and(eq(leads.status, "open"), notInArray(leads.stage, stages.map((s) => s.key)))).groupBy(leads.stage).limit(1);
  return stuck;
}

async function makeLive(tx: Tx, actor: Actor, version: number, before: Config, next: Config) {
  const stuck = await strandedLeads(tx, next);
  if (stuck) {
    const name = before.modules.sales.settings.stages.find((s) => s.key === stuck.stage)?.name ?? stuck.stage;
    throw new UserError(`${stuck.n === 1 ? "1 open lead is" : `${stuck.n} open leads are`} in "${name}". Move ${stuck.n === 1 ? "it" : "them"} to another stage first.`);
  }
  const live = await tx.update(tenantSettings).set({ configVersion: version, updatedAt: new Date() }).where(eq(tenantSettings.tenantId, actor.tenantId)).returning({ id: tenantSettings.tenantId });
  if (!live.length) throw new ForbiddenError();
}

const latest = async (tx: Tx) => (await tx.select({ n: sql<number>`coalesce(max(${configVersions.version}), 0)::int` }).from(configVersions))[0]!.n;

/** Gives a workspace from an earlier release its first stored version. Returns the version now live. */
export async function ensureVersion(tx: Tx, actor: Actor) {
  const { version, config } = await loadConfig(tx);
  if (version) return version;
  const n = (await latest(tx)) + 1;
  await tx.insert(configVersions).values({ tenantId: actor.tenantId, source: "member", createdBy: actor.userId, version: n, document: config, summary: "Starting setup" });
  await makeLive(tx, actor, n, config, config);
  return n;
}

/**
 * Validates the changes and makes them live as a new version. `expected` is the version the person was
 * looking at; if it is no longer live, nothing is changed.
 */
export async function changeConfig(actor: Actor, build: (current: Config) => { changes: ConfigChange[]; summary: string }, expected?: number) {
  if (!can(actor.role, "config.manage")) throw new ForbiddenError();
  try {
    return await withTenant(actor, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${lockKey(actor.tenantId)})`);
      const { version, config } = await loadConfig(tx);
      if (expected !== undefined && expected !== version) throw new UserError(STALE);
      const { changes, summary } = build(config);
      const parsed = changes.map((c) => ConfigChange.parse(c));
      const next = applyChanges(config, parsed);
      if (JSON.stringify(next) === JSON.stringify(config)) return version;
      await ensureVersion(tx, actor);
      const n = (await latest(tx)) + 1;
      await tx.insert(configVersions).values({ tenantId: actor.tenantId, source: "member", createdBy: actor.userId, version: n, document: next, changes: parsed, summary });
      await makeLive(tx, actor, n, config, next);
      await writeAudit(tx, actor, "config.changed", { entityType: "config", entityId: String(n), details: { summary, version: n } });
      return n;
    });
  } catch (e) {
    if (pgErrorCode(e) === UNIQUE_VIOLATION) throw new UserError(STALE);
    throw e;
  }
}

/** Points the workspace back at an earlier version. Records are untouched, and the newer versions stay. */
export async function restoreConfig(actor: Actor, version: number) {
  if (!can(actor.role, "config.manage")) throw new ForbiddenError();
  await withTenant(actor, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${lockKey(actor.tenantId)})`);
    const now = await loadConfig(tx);
    const [target] = await tx.select({ document: configVersions.document }).from(configVersions).where(eq(configVersions.version, version));
    if (!target) throw new UserError("That version doesn't exist.");
    if (version === now.version) throw new UserError("That version is already in use.");
    const doc = Config.safeParse(target.document);
    if (!doc.success) throw new UserError("That version is too old to use with the current release.");
    await makeLive(tx, actor, version, now.config, doc.data);
    await writeAudit(tx, actor, "config.restored", { entityType: "config", entityId: String(version), details: { version, from: now.version } });
  });
}

export async function listVersions(actor: Actor) {
  if (!can(actor.role, "config.manage")) throw new ForbiddenError();
  return withTenant(actor, (tx) =>
    tx.select({ version: configVersions.version, summary: configVersions.summary, source: configVersions.source, at: configVersions.createdAt, who: users.name })
      .from(configVersions).leftJoin(users, eq(users.id, configVersions.createdBy)).orderBy(desc(configVersions.version)).limit(100));
}

export const setModule = (actor: Actor, module: ModuleKey, enabled: boolean) =>
  changeConfig(actor, () => ({ changes: [{ op: "enable_module", module, enabled }], summary: `Turned ${enabled ? "on" : "off"} ${MODULES[module].name}` }));

type Typed = { key?: string; name: string };
export type PipelineInput = { stages: Typed[]; sources: Typed[]; lostReasons: Typed[] };

/** Gives new options a key, and keeps the keys of ones that were only renamed or moved. */
function resolveOptions(current: readonly Option[], input: Typed[], keepRemoved: boolean): Option[] {
  const names = input.map((i) => ({ ...i, name: i.name.trim() })).filter((i) => i.name || i.key);
  const taken = new Set(current.map((c) => c.key));
  const next: Option[] = names.map(({ key, name }) => {
    const known = (key && current.find((c) => c.key === key && !c.retired)) || current.find((c) => c.retired && c.name.toLowerCase() === name.toLowerCase());
    if (known) return { key: known.key, name };
    const k = keyFor(name, taken);
    taken.add(k);
    return { key: k, name };
  });
  if (!keepRemoved) return next;
  const removed = current.filter((c) => !next.some((n) => n.key === c.key || n.name.toLowerCase() === c.name.toLowerCase()));
  return [...next, ...removed.map((r) => ({ ...r, retired: true }))];
}

export const savePipeline = (actor: Actor, input: PipelineInput, expected: number) =>
  changeConfig(actor, (c) => {
    const now = c.modules.sales.settings;
    const settings = {
      stages: resolveOptions(now.stages, input.stages, false),
      sources: resolveOptions(now.sources, input.sources, true),
      lostReasons: resolveOptions(now.lostReasons, input.lostReasons, true),
    };
    const parts = [["stages", "pipeline stages"], ["sources", "lead sources"], ["lostReasons", "lost reasons"]] as const;
    const changed = parts.filter(([k]) => JSON.stringify(settings[k]) !== JSON.stringify(now[k])).map(([, label]) => label);
    return { changes: [{ op: "set_settings", module: "sales", settings }], summary: `Changed ${changed.join(" and ") || "nothing"}` };
  }, expected);

/** One key for each row, in order: the one it had, or a new one made from its name. */
function keysFor(current: readonly { key: string }[], rows: Typed[]) {
  const taken = new Set(current.map((c) => c.key));
  return rows.map((r) => {
    if (r.key && current.some((c) => c.key === r.key)) return r.key;
    const k = keyFor(r.name, taken);
    taken.add(k);
    return k;
  });
}

export type ChecklistInput = { key?: string; name: string; items: string[] }[];
export const saveChecklists = (actor: Actor, input: ChecklistInput, expected: number) =>
  changeConfig(actor, (c) => {
    const kept = input.map((i) => ({ ...i, name: i.name.trim(), items: i.items.map((x) => x.trim()).filter(Boolean) })).filter((i) => i.name || i.items.length);
    const keys = keysFor(c.modules.jobs.settings.checklists, kept);
    return { changes: [{ op: "set_settings", module: "jobs", settings: { checklists: kept.map((k, i) => ({ key: keys[i]!, name: k.name, items: k.items })) } }], summary: "Changed job checklists" };
  }, expected);

export type BillingInput = Omit<BillingSettings, "taxRates" | "defaultTax"> & { taxRates: { key?: string; name: string; rate: number }[]; usualTax: number | null };
/** `usualTax` is the position in the list, since a tax that was just typed in has no key yet. */
export const saveBilling = (actor: Actor, { usualTax, ...input }: BillingInput, expected: number) =>
  changeConfig(actor, (c) => {
    const keys = keysFor(c.modules.billing.settings.taxRates, input.taxRates);
    const taxRates = input.taxRates.map((t, i) => ({ key: keys[i]!, name: t.name.trim(), rate: t.rate }));
    return { changes: [{ op: "set_settings", module: "billing", settings: { ...input, taxRates, defaultTax: usualTax === null ? null : (taxRates[usualTax]?.key ?? null) } }], summary: "Changed estimate and invoice settings" };
  }, expected);

export type PortalInput = Omit<PortalSettings, "visitTypes"> & { visitTypes: { key?: string; name: string; minutes: number }[] };
export const savePortal = (actor: Actor, input: PortalInput, expected: number) =>
  changeConfig(actor, (c) => {
    const kept = input.visitTypes.map((v) => ({ ...v, name: v.name.trim() })).filter((v) => v.name);
    const keys = keysFor(c.modules.portal.settings.visitTypes, kept);
    return { changes: [{ op: "set_settings", module: "portal", settings: { ...input, visitTypes: kept.map((v, i) => ({ key: keys[i]!, name: v.name, minutes: v.minutes })) } }], summary: "Changed customer portal settings" };
  }, expected);
