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
| `os_portal` | The customer portal | Anything but chosen columns of the signed-in customer's own records. It changes things only through the `app.portal_*` functions |

The app refuses to start if any of the four runtime connections uses a stronger role. Agency staff therefore can't browse a customer's records. Support access, when it is built, will be granted by the customer, time-limited and logged.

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
| `src/lib/modules` | Feature registry, versioned configuration, the check every feature starts with |
| `src/lib/customers` | Customers, duplicates and merging, timeline, follow-ups, files |
| `src/lib/sales` | Leads, pipeline, report, website forms |
| `src/lib/people` | Working hours, time off, tasks, performance, handing work over |
| `src/lib/portal` | The customer portal: `staff.ts` for the team's side, `customer.ts` for the customer's |
| `src/lib/work` | Jobs, appointments, checklists, time, the schedule |
| `src/lib/billing` | Services and prices, estimates, invoices, payments, the money report, Stripe |
| `src/lib/storage.ts` | Private object storage (S3 protocol) |
| `src/lib/platform` | What the agency does: create, approve, suspend |
| `src/app` | Pages and server actions, kept thin |

## Configuration

What differs between customers is a document validated by `src/lib/modules/registry.ts`, never code.

- **Module**: a feature area with a manifest: dependencies, permissions, navigation and a schema for its settings. Turning one off hides it, refuses its actions and keeps its data.
- **Version**: each change adds an immutable row to `config_versions`; `tenant_settings.config_version` says which is live. Going back points at an earlier row. Change and live version are written together with the activity log.
- **Change**: a typed operation (`ConfigChange`). People use these today; templates and the AI assistant will use the same ones.
- Removing a stage is refused while open leads are in it. A lock held by anything that places a lead makes that hold under concurrent use. Removed sources and lost reasons are retired, so old records keep their label.

## Customers and sales

- Owners, administrators, managers, salespeople and receptionists can see customer and lead records. Technicians see only the customers on jobs they are assigned to (see [Jobs](#jobs-and-the-schedule)).
- A won lead always belongs to a customer. Lookalikes (same email, phone or name) are shown for a person to decide, and never linked automatically, because a website visitor can type anyone's email.
- Merging moves every related row and archives the empty record. `FOLLOWS_MERGE` lists what moves, and a test compares it with the database's foreign keys.
- The communication history holds what people log by hand. Phase 5 adds connected email, text and calls to the same timeline.

### Website forms

A visitor has no account, so row-level security refuses them everything. Two database functions are the only way in: `app.public_form` returns a live form's heading, and `app.capture_lead` adds one lead to that form's workspace. The form's key is public and grants nothing else. Submissions are validated, rate-limited per address and per form, and repeated ones are ignored.

### Files

Browsers upload to and download from private storage directly, with links signed for one object that expire within minutes. Keys are `<workspace>/<file>`. A file appears only after the server has checked that it arrived with the promised size. Its type comes from its own bytes, and anything that isn't a known image or PDF is only offered as a download.

## Jobs and the schedule

- A job is the work; an appointment is a time someone goes. A job can have several, and an appointment can stand alone, such as a visit to measure. Assigning people to an appointment is what gives them the job.
- Technicians read only the jobs and appointments they are assigned to, and those jobs' customers, addresses and files. They can clock their own time, tick steps, add photos and notes, and complete the job; a database trigger refuses any other change. Billing tables return them nothing, so no price reaches their phone. Losing the assignment ends the access.
- Booking someone twice is allowed after a warning that names the clash, because real crews overlap.
- A checklist is copied onto a job when it is created, so changing the template never rewrites work in progress. Completing a job keeps what was done, who did it and the customer's sign-off. A manager can reopen it.

## Estimates, invoices and payments

- Totals are worked out on the server in integer cents from the lines, discount and tax rate, in `src/lib/billing/math.ts`. The browser uses the same code for its preview only.
- Lines copy the catalog's name and price. Later price changes don't alter a document that exists. An issued invoice can't be edited, only paid, refunded or voided.
- The amount paid is the sum of payment records. No role can delete one, and a refund is kept on the payment it returns.
- Roles: salespeople write estimates and can see invoices. Managers and above write invoices and refund. Receptionists can record a payment. Technicians see none of it.

### Customers' links

An estimate or invoice is opened with a long random key, without an account. The key opens that one document and nothing else, through database functions. Approving names the version the customer read; if the estimate changed since, the approval is refused and they see the new one. An approval keeps the typed name, an optional drawn signature, the time and the address it came from. A trigger stops the approved estimate from changing afterwards. This is the app's own record of consent, not a third-party e-signature certificate.

### Card payments

Each business connects its own Stripe account and customers pay on Stripe's page, so card details never reach this app. Amounts are set by the server. Only a signed webhook records a payment, through a database function that matches the Stripe account to the workspace and ignores repeats. See [Operations](OPERATIONS.md#online-payments) for setup.

Payment reminders are sent by a person from the invoice. Automatic ones come with the job queue in phase 5.

## People

- A manager sets each person's usual week. Booking someone outside it, or while they are off, warns and names the reason, the same way a clash does.
- People ask for time off and a manager or above answers. Nobody except an owner can decide their own; the database refuses it too. A technician sees only their own hours, time off, tasks and numbers.
- Tasks are for the team. Follow-ups stay on a customer. Both appear in one list.
- Performance is counted from the records when the page opens, never stored, so it can't drift from the work. Each person can see their own numbers.
- Handing over moves someone's open leads, tasks, follow-ups and coming visits to one person. Finished work keeps the name of who did it.

## Customer portal

A customer is not a workspace member, and their session can't open the workspace.

- **Identity.** A portal account is one email address for one customer in one workspace. Only the team creates one. The same person dealing with two businesses has two unrelated accounts.
- **Signing in.** A single-use link, emailed on request (30 minutes) or made by the team (7 days). The link opens a page with a button, so a mail scanner that follows links doesn't use it up. The sign-in page gives the same answer whether or not an address has access. Sessions last 60 days, or 14 without use, and end at once when access is removed.
- **Reading and changing.** `withPortal` passes the database a hash of the session and nothing else. The database works out the customer from it on every query, so there is no customer or workspace id to forge. Row policies limit it to that customer's records, column grants leave out internal notes, costs and tags, and drafts stay hidden. It can't write to any table; changes go through `app.portal_*` functions. A photo or file is hidden until someone on the team shares it.
- **Booking.** Off until the business lists the kinds of visit customers can book and marks who can be booked. The free times come from those people's hours, time off and visits, and are checked again under a lock when the customer confirms.
- **Signing.** A signed document keeps its exact text, the typed name, the optional drawing, the time and the address it came from, and can't be changed afterwards. Like an estimate's approval, it is the app's own record of consent.

## Design for later phases

None of this section is built. It fixes the decisions later phases depend on.

### Modules, templates and configuration

- **Industry template**: data, not code. A versioned bundle of enabled modules, pipeline stages, custom fields, record types, services, checklists, automations and dashboard layout. A new industry is a new bundle.
- **Custom records**: industry-specific things such as roof inspections, equipment or vehicles are record types defined in configuration, with values validated on write and stored as JSONB next to typed core columns.

`tenants` gains `template_key`, `template_version` and `release_channel`.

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

Two separate flows. Customers charging *their* customers is [built](#card-payments). The agency billing its customers, through its own Stripe account, comes with phase 8.

## Phase plan

| Phase | From the product brief | Added by the self-service brief |
|---|---|---|
| 1. Foundation (built) | Database, sign-in, isolation, roles, branding, audit log | Isolation checks in CI, self-service team management |
| 2. Customers and sales (built) | Customers, leads, pipeline, search, duplicates | Module registry, versioned configuration |
| 3. Work and billing (built) | Scheduling, jobs, estimates, invoices, Stripe | Customer-configurable services and prices |
| 4. Portal and people (built) | Customer portal, employee scheduling and performance | Customer-configurable online booking |
| 5. Integrations and automation | Email, SMS, calls, workflow builder | Job queue, welcome emails, agency alerts, customer-configurable dashboards |
| 6. AI | Assistant, receptionist | AI configuration assistant, AI support |
| 7. Industry templates | The seven industries | Automatic template selection |
| 8. CRM Factory | Agency administration, custom domains, delivery tracking | Orders, automatic provisioning, licenses, billing, staged rollout |
| 9. Hardening | Penetration, load and recovery testing | Automated restore drills, health monitoring |

Each phase ships with storage, permissions and tests, and is usable on its own.
