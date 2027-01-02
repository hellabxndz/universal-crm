import { getTableColumns, getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { assertRestrictedRoles } from "@/db";
import * as schema from "@/db/schema";
import { owner } from "./support/fixtures";

// These checks read the database catalog, so they cover tables that later phases add
// without anyone having to remember to write an isolation test for them.

const tables = await owner<{ name: string; rls: boolean; tenant: boolean }[]>`
  select c.relname as name, c.relrowsecurity as rls,
         exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped) as tenant
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname <> 'schema_migrations'`;

describe("every table", () => {
  it("has row-level security on", () => {
    expect(tables.length).toBeGreaterThan(10);
    expect(tables.filter((t) => !t.rls)).toEqual([]);
  });

  it("with a tenant_id is limited to the current workspace in every os_app policy", async () => {
    const policies = await owner<{ tablename: string; policyname: string; cmd: string; qual: string | null; with_check: string | null }[]>`
      select tablename, policyname, cmd, qual, with_check from pg_policies where schemaname = 'public' and ('os_app' = any(roles) or 'public' = any(roles))`;
    const scoped = (e: string | null) => e === null || /tenant_id = \( SELECT app\.(writable_)?tenant_id\(\)/.test(e);
    const tenantTables = new Set(tables.filter((t) => t.tenant).map((t) => t.name));
    const loose = policies.filter((p) => tenantTables.has(p.tablename) && !(scoped(p.qual) && scoped(p.with_check) && (p.qual ?? p.with_check)));
    expect(loose).toEqual([]);
    const writes = policies.filter((p) => tenantTables.has(p.tablename) && p.tablename !== "audit_log" && p.cmd !== "SELECT");
    expect(writes.filter((p) => !`${p.qual} ${p.with_check}`.includes("writable_tenant_id"))).toEqual([]);
  });

  it("is never owned by a runtime role, and views don't bypass policies", async () => {
    expect(await owner`select relname from pg_class where relnamespace = 'public'::regnamespace and relowner in (select oid from pg_roles where rolname in ('os_app', 'os_auth', 'os_platform', 'os_portal'))`).toHaveLength(0);
    expect(await owner`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('v', 'm') and not coalesce(reloptions::text like '%security_invoker=true%', false)`).toHaveLength(0);
  });

  it("links to another workspace table only through (tenant_id, …) foreign keys", async () => {
    const fks = await owner<{ name: string }[]>`
      select con.conname as name from pg_constraint con
      where con.contype = 'f' and con.connamespace = 'public'::regnamespace
        and con.confrelid <> 'tenants'::regclass
        and exists (select 1 from pg_attribute a where a.attrelid = con.confrelid and a.attname = 'tenant_id')
        and not exists (select 1 from pg_attribute a where a.attrelid = con.conrelid and a.attnum = any(con.conkey) and a.attname = 'tenant_id')`;
    expect(fks.map((f) => f.name)).toEqual([]);
  });
});

describe("runtime roles", () => {
  it("connect with least privilege", async () => {
    await expect(assertRestrictedRoles()).resolves.toBeUndefined();
  });

  it("keep secrets and business data apart", async () => {
    const [r] = await owner`select
      has_column_privilege('os_app', 'users', 'password_hash', 'select') as app_hash,
      has_table_privilege('os_app', 'sessions', 'select') as app_sessions,
      has_table_privilege('os_app', 'user_mfa', 'select') as app_mfa,
      has_column_privilege('os_app', 'invitations', 'token_hash', 'select') as app_invite_token,
      has_table_privilege('os_app', 'platform_audit_log', 'select') as app_platform,
      has_table_privilege('os_app', 'memberships', 'insert') as app_join,
      has_column_privilege('os_platform', 'users', 'password_hash', 'select') as platform_hash,
      has_table_privilege('os_platform', 'sessions', 'select') as platform_sessions,
      has_table_privilege('os_platform', 'audit_log', 'select') as platform_activity,
      has_table_privilege('os_auth', 'platform_staff', 'insert') as auth_staff,
      has_table_privilege('os_platform', 'platform_staff', 'insert') as platform_staff`;
    expect(Object.entries(r!).filter(([, allowed]) => allowed)).toEqual([]);
  });

  it("let a business's customers read only their own rows, and change nothing directly", async () => {
    const policies = await owner<{ tablename: string; cmd: string; qual: string }[]>`select tablename, cmd, qual from pg_policies where schemaname = 'public' and 'os_portal' = any(roles)`;
    expect(policies.length).toBeGreaterThan(8);
    expect(policies.filter((p) => p.cmd !== "SELECT" || !/^\(?\(tenant_id = \( SELECT app\.portal_tenant\(\)/.test(p.qual))).toEqual([]);
    // Either the customer is named in the policy, or the row is reached through a table whose policy names them.
    const through = /SELECT app\.portal_customer\(\)|FROM invoices/;
    expect(policies.filter((p) => p.tablename !== "tenant_settings" && !through.test(p.qual))).toEqual([]);
    expect(await owner`select c.relname, p.priv from pg_class c, unnest(array['insert','update','delete']) p(priv) where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      and (has_table_privilege('os_portal', c.oid, p.priv) or (p.priv <> 'delete' and has_any_column_privilege('os_portal', c.oid, p.priv)))`).toHaveLength(0);
  });

  it("can't edit or erase either activity log", async () => {
    const rows = await owner`select r.role, t.name, p.priv from unnest(array['os_app','os_auth','os_platform','os_portal']) r(role), unnest(array['audit_log','platform_audit_log']) t(name), unnest(array['update','delete','truncate']) p(priv)
      where has_table_privilege(r.role, t.name, p.priv)`;
    expect(rows).toHaveLength(0);
  });
});

it("schema.ts matches the database", async () => {
  const cols = await owner<{ t: string; c: string; nn: boolean }[]>`
    select c.relname as t, a.attname as c, a.attnotnull as nn from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and c.relname not in ('schema_migrations', 'widgets')`; // widgets: see isolation.test.ts
  const actual = cols.map((c) => `${c.t}.${c.c}${c.nn ? " not null" : ""}`).sort();
  const declared = Object.values(schema)
    .filter((v) => is(v, PgTable))
    .flatMap((t) => Object.values(getTableColumns(t as PgTable)).map((c) => `${getTableName(t as PgTable)}.${c.name}${c.notNull ? " not null" : ""}`))
    .sort();
  expect(declared).toEqual(actual);
});
