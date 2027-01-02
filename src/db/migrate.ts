/**
 * Applies db/migrations/*.sql in order as the owner role, each in its own transaction, and makes sure
 * the four runtime roles exist. Applied files are checksummed: editing one afterwards is an error.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import postgres from "postgres";
import { normalizeDatabaseUrl } from "./url";

const RUNTIME_ROLES = { os_app: "DATABASE_APP_URL", os_auth: "DATABASE_AUTH_URL", os_platform: "DATABASE_PLATFORM_URL", os_portal: "DATABASE_PORTAL_URL" };

export async function migrate(env: Record<string, string | undefined> = process.env, log: (m: string) => void = console.log) {
  const missing = ["DATABASE_OWNER_URL", ...Object.values(RUNTIME_ROLES)].filter((k) => !env[k]);
  if (missing.length) throw new Error(`Not set: ${missing.join(", ")}. See .env.example.`);
  const sql = postgres(normalizeDatabaseUrl(env.DATABASE_OWNER_URL!), { max: 1, onnotice: () => {} });
  try {
    // One migrator at a time, for deploys that start several instances.
    await sql`select pg_advisory_lock(7231001)`;
    for (const [role, key] of Object.entries(RUNTIME_ROLES)) {
      const url = new URL(env[key]!);
      if (decodeURIComponent(url.username) !== role) throw new Error(`${key} must use the role ${role}.`);
      const password = decodeURIComponent(url.password).replaceAll("'", "''");
      if (!password) throw new Error(`${key} has no password.`);
      const [found] = await sql<{ bad: boolean }[]>`select rolsuper or rolbypassrls as bad from pg_roles where rolname = ${role}`;
      if (found?.bad) throw new Error(`Role ${role} can bypass row-level security. Fix it before migrating.`);
      await sql.unsafe(`${found ? "ALTER" : "CREATE"} ROLE ${role} LOGIN PASSWORD '${password}'`);
    }
    await sql`create table if not exists public.schema_migrations (name text primary key, checksum text not null, applied_at timestamptz not null default now())`;
    const applied = new Map((await sql<{ name: string; checksum: string }[]>`select name, checksum from public.schema_migrations`).map((r) => [r.name, r.checksum]));
    const dir = path.join(process.cwd(), "db/migrations");
    for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      const body = readFileSync(path.join(dir, name), "utf8");
      const checksum = createHash("sha256").update(body).digest("hex");
      if (applied.has(name)) {
        if (applied.get(name) !== checksum) throw new Error(`${name} was changed after it was applied. Add a new migration instead.`);
        continue;
      }
      await sql.begin(async (tx) => {
        await tx.unsafe(body);
        await tx`insert into public.schema_migrations (name, checksum) values (${name}, ${checksum})`;
      });
      log(`Applied ${name}`);
    }
    log("Database is up to date.");
  } finally {
    await sql.end({ timeout: 2 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  config({ path: [".env.local", ".env"], quiet: true });
  migrate().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
