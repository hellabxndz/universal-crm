# Working in this repository

This repository is public. Never commit secrets, customer names or data, or details of the agency's internal systems.

## Rules that keep customers apart
1. Business data is read and written only inside `withTenant(actor, …)`. `authDb()` is for `src/lib/auth`, `platformDb()` for `src/lib/platform`, `withPortal` for `src/lib/portal/customer.ts`.
2. Every business table has `tenant_id uuid not null references tenants`, `unique (tenant_id, id)`, and `select app.protect_tenant_table('<table>')` in the same migration. Add stricter policies where a role shouldn't see everything.
3. A foreign key to another business table includes the tenant: `foreign key (tenant_id, customer_id) references customers (tenant_id, id)`. People are referenced through `memberships (tenant_id, user_id)`.
4. The workspace comes from the session (`requireActor`, `requireMember`), never from a form, URL or header.
5. Every change writes `writeAudit` in the same transaction.

`tests/catalog.test.ts` enforces 2 and 3 for any new table. If it fails, fix the table, not the test.

## Conventions
- Business logic for a feature starts with `inModule(actor, permission, …)` (`src/lib/modules/config.ts`), which checks the role and that the feature is on. Anything that puts a lead in a stage uses `inPipeline`.
- A table only some roles may use calls `app.protect_tenant_table(table, readers, writers, deleters)`.
- A new table that points at `customers` is added to `FOLLOWS_MERGE`, or merging would leave its rows behind.
- What a customer can configure lives in `src/lib/modules/registry.ts` and changes only through `changeConfig`.
- Technicians reach only their assigned jobs, through the `technician_*` policies in `0003_work_and_billing.sql`. A new table they need gets its own, and never shows prices.
- Pages opened without an account (`/f`, `/e`, `/i`) reach data only through a `SECURITY DEFINER` function that takes the link's key. A payment from a provider is recorded only from its signed webhook.
- The customer portal (`/portal`) connects as `os_portal`, which reads only granted columns of the signed-in customer's rows and writes only through `app.portal_*` functions. Grant single columns, never internal notes, costs or drafts, and never take a customer id from a request.
- Business logic lives in `src/lib/<area>` and takes an `Actor`. Server actions only parse input, call it, and go through `run()`. The AI assistant and automations will call these same functions.
- Migrations are plain SQL in `db/migrations`, append-only, and safe while the previous release is still running (add first, remove a release later). Update `src/db/schema.ts` to match.
- Money is integer cents plus a currency. Times are `timestamptz`, shown in the workspace's time zone.
- Expected failures throw `UserError` with a sentence the person can act on.
- No placeholder pages, sample data or simulated integrations. An integration that isn't connected says so.
- New permissions go in `src/lib/permissions.ts`, with a test for a role that is refused.
- Next.js docs for the installed version are in `node_modules/next/dist/docs/`.
