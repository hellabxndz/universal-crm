# Architecture

One Next.js application and one PostgreSQL database serve every customer. Customers differ by data and configuration, never by code or deployment.

## Isolation

Three independent layers have to fail before one customer could see another's data.

1. **The session** is tied to one workspace, and its cookie to one address. The workspace is never taken from a request.
2. **The application** does all business reads and writes inside `withTenant`, a transaction scoped to one workspace and one person.
3. **The database** applies row-level security to every table. It doesn't trust the scope it is given: `app.tenant_id()` returns a workspace only if that person is an active member of it at that moment. A forged workspace id, a forgotten `WHERE` or raw SQL returns nothing.

Limits of this design: the application is trusted to say which person is acting. Code that could run arbitrary SQL as `os_app` could claim to be someone else, so SQL is always parameterized and no feature (including AI) may run SQL it was given.

### Database roles

| Role | Used for | Can't reach |
|---|---|---|
| `os_owner` | Migrations and the first-admin script | Not present in the running app |
| `os_app` | Everything inside a workspace | Password hashes, sessions, two-step secrets, other workspaces |
| `os_auth` | Sign-in, sessions, accepting invitations | Workspace activity and business data |
| `os_platform` | Agency console | Business data, activity logs, sessions, password hashes |

The app refuses to start if any of the three runtime connections uses a stronger role. Agency staff therefore can't browse a customer's records. Support access, when it is built, will be granted by the customer, time-limited and logged.

### Workspace status

| Status | Customer's team | Reached by |
|---|---|---|
| `draft` | Can't enter | Created in the console |
| `active` | Normal use | An agency administrator's approval |
| `suspended` | Read-only; the database refuses writes | Administrator, with a reason and the date notice was given |
| `closed` | No access | Phase 8, after the export window |

Suspension never deletes or hides data. Agency actions appear in the customer's own activity log.

## Code map

| Path | Holds |
|---|---|
| `db/migrations` | The database, in plain SQL. Source of truth |
| `src/db` | Connections, `withTenant`, typed schema, migration runner |
| `src/lib/auth` | Passwords (scrypt), sessions, two-step sign-in, invitations, request context |
| `src/lib/workspace` | What a customer's team does: team, settings, activity |
| `src/lib/platform` | What the agency does: create, approve, suspend |
| `src/app` | Pages and server actions, kept thin |

## Design for later phases

None of this section is built. It fixes the decisions later phases depend on.

### Modules, templates and configuration

- **Module**: a feature area in code (`customers`, `jobs`, `invoicing`, `ai_receptionist`) with a manifest: key, dependencies, permissions, navigation, and a Zod schema for its settings.
- **Industry template**: data, not code. A versioned bundle of enabled modules, pipeline stages, custom fields, record types, services, checklists, automations and dashboard layout. A new industry is a new bundle.
- **Custom records**: industry-specific things such as roof inspections, equipment or vehicles are record types defined in configuration, with values validated on write and stored as JSONB next to typed core columns.
- **Configuration version**: each workspace points at one immutable, validated version. Every change, by a person, a template or AI, creates a new version from a patch. Rolling back points at an earlier version.

```
config_versions (tenant_id, version, document jsonb, patch jsonb, source, created_by, approved_by, created_at)
tenants         + config_version, template_key, template_version, release_channel
```

### AI that changes configuration

The assistant never edits code or writes to tables. It proposes a configuration patch or calls the same `src/lib` functions a person's click would, as that person, with their permissions.

1. Turn the request into a typed patch.
2. Validate it against the module schemas and the workspace's license.
3. Classify it: *safe* (add a service, reorder a dashboard), *consequential* (prices, customer messages, payments, permissions, deletions) or *unsupported*.
4. Show the exact difference. Safe changes apply when the person confirms. Consequential ones need an owner or administrator. Unsupported ones become a request to the agency.
5. Apply as a new version, log it, and offer undo.

Text from customers, emails, calls and documents is treated as data and can't grant permission.

### Orders and automatic provisioning

```
draft order -> contract accepted (verified e-signature event)
            -> payment received (verified Stripe event)
            -> configuration proposed from requirements -> validated
            -> provisioning rule:
                 standard and valid          -> workspace opens, owner invited
                 custom, sensitive or failed -> agency approval queue
```

- The rule is a platform setting: `always ask` or `automatic for standard configurations`.
- Each step is a durable job with an idempotency key, so a repeated webhook can't create a second workspace, and a failed step resumes where it stopped.
- Automatic steps are logged with `actor_kind = 'system'`, which the activity log already supports.
- A browser redirect or a salesperson's click never counts as payment; only a signed event from the provider does.

### Licenses

`licenses (tenant_id, plan, modules, seat_limit, status, current_period_end, grace_until)`. Payment events move a license through `active`, `past_due`, `grace` and `restricted`. Reminders are automatic. Making a workspace read-only asks an agency administrator first, because it depends on the agreement's notice period. Export always stays available.

### Background work

A `jobs` table in PostgreSQL, claimed with `FOR UPDATE SKIP LOCKED`, with retries, backoff, a dead-letter state and idempotency keys. Events are written to an outbox in the same transaction as the change that caused them, so an automation can't fire for a change that was rolled back. A fourth runtime role, `os_worker`, runs one workspace per job under its own policies.

### Releases and rollback

- One deployment for everyone. New behavior ships switched off and opens by `release_channel`: internal, early, then stable.
- Migrations add before they remove, so the previous release keeps working and a rollback needs no database change.
- A rollout pauses when errors or health checks worsen for the early group, and the agency is alerted.
- CI must pass, including the isolation tests, before anything is released.

### Payments

Two separate flows. The agency bills its customers through its own Stripe account. Each customer charges *their* customers through their own connected Stripe account, so the agency never holds that money. Card details are entered only on Stripe's pages. Invoices are marked paid only by verified webhooks.

### Customer portal

End customers are not workspace members. They get a separate identity tied to one contact in one workspace, a separate session type and database role, and sign in with emailed links.

### Files

Private object storage, keys prefixed by workspace, short-lived signed links issued after a permission check. Logos are the only files kept in the database.

## Phase plan

| Phase | From the product brief | Added by the self-service brief |
|---|---|---|
| 1. Foundation (built) | Database, sign-in, isolation, roles, branding, audit log | Isolation checks in CI, self-service team management |
| 2. Customers and sales | Customers, leads, pipeline, search, duplicates | Module registry, versioned configuration |
| 3. Work and billing | Scheduling, jobs, estimates, invoices, Stripe | Customer-configurable services and prices |
| 4. Portal and people | Customer portal, employee scheduling and performance | Customer-configurable dashboards |
| 5. Integrations and automation | Email, SMS, calls, workflow builder | Job queue, welcome emails, agency alerts |
| 6. AI | Assistant, receptionist | AI configuration assistant, AI support |
| 7. Industry templates | The seven industries | Automatic template selection |
| 8. CRM Factory | Agency administration, custom domains, delivery tracking | Orders, automatic provisioning, licenses, billing, staged rollout |
| 9. Hardening | Penetration, load and recovery testing | Automated restore drills, health monitoring |

Each phase ships with storage, permissions and tests, and is usable on its own.
