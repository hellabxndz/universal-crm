import "server-only";
import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import { normalizeDatabaseUrl } from "./url";

export { schema };
type Db = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type TenantScope = { tenantId: string; userId: string };

type Pool = "app" | "auth" | "platform" | "portal";
const ENV: Record<Pool, string> = { app: "DATABASE_APP_URL", auth: "DATABASE_AUTH_URL", platform: "DATABASE_PLATFORM_URL", portal: "DATABASE_PORTAL_URL" };
const cache = globalThis as unknown as { __dbPools?: Partial<Record<Pool, { db: Db; client: postgres.Sql }>> };

function pool(name: Pool) {
  const pools = (cache.__dbPools ??= {});
  return (pools[name] ??= connect(name));
}

function connect(name: Pool) {
  const url = process.env[ENV[name]];
  if (!url) throw new Error(`${ENV[name]} is not set. See .env.example.`);
  const max = process.env.VERCEL ? 3 : name === "app" ? 10 : 4;
  // prepare: false keeps this compatible with transaction-mode poolers (Neon, PgBouncer).
  const client = postgres(normalizeDatabaseUrl(url), { max, prepare: false, idle_timeout: 20, onnotice: () => {} });
  return { client, db: drizzle(client, { schema }) };
}

/**
 * The only way to reach business data. Runs `fn` in a transaction scoped to one workspace and one
 * person; the database checks that the person is an active member before any row is visible.
 */
export function withTenant<T>(scope: TenantScope, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return pool("app").db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${scope.tenantId}, true), set_config('app.user_id', ${scope.userId}, true)`);
    return fn(tx);
  });
}

/**
 * A business's customer, signed in to its portal. Takes the hash of their session rather than an id: the
 * database works out which customer that is, and shows this role nothing else. For src/lib/portal.
 */
export function withPortal<T>(sessionHash: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return pool("portal").db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.portal_session', ${sessionHash}, true)`);
    return fn(tx);
  });
}

/** Identity only: users, sessions, MFA, invitations being accepted. For src/lib/auth. */
export const authDb = () => pool("auth").db;
/** Agency control plane. For src/lib/platform. */
export const platformDb = () => pool("platform").db;
/** os_app outside any workspace, where every table reads as empty. For health checks and tests. */
export const unscopedAppDb = () => pool("app").db;

export async function closeDb() {
  const pools = cache.__dbPools ?? {};
  cache.__dbPools = {};
  await Promise.all(Object.values(pools).map((p) => p.client.end({ timeout: 2 })));
}

/** SQLSTATE of a failed query; drizzle wraps the driver's error. */
export function pgErrorCode(e: unknown): string | undefined {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.cause?.code ?? err?.code;
}
export const UNIQUE_VIOLATION = "23505";
export const FOREIGN_KEY_VIOLATION = "23503";
export const CHECK_VIOLATION = "23514";
export const INSUFFICIENT_PRIVILEGE = "42501";

/** Refuses to start with a role that could read across workspaces. */
export async function assertRestrictedRoles() {
  for (const name of Object.keys(ENV) as Pool[]) {
    const [r] = await pool(name).client<{ role: string; unsafe: boolean }[]>`
      select r.rolname as role,
             r.rolsuper or r.rolbypassrls or exists (select 1 from pg_class c where c.relowner = r.oid and c.relkind = 'r') as unsafe
      from pg_roles r where r.rolname = current_user`;
    if (!r || r.role !== `os_${name}` || r.unsafe) {
      throw new Error(`${ENV[name]} must connect as the restricted role os_${name}, not "${r?.role}". Workspace isolation depends on it.`);
    }
  }
}
