# BLING Business OS

A white-label CRM and business operating system by BLING MARKETING LLC. One codebase serves every customer; each customer gets an isolated, branded workspace.

**Status:** phases 1 to 4 of 9 are built. Phase 1: database, sign-in, tenant isolation, teams and roles, branding, and a first agency console. Phase 2: customer records, leads and the sales pipeline, website lead forms, and versioned workspace configuration. Phase 3: scheduling, jobs with a phone view for technicians, estimates customers approve and sign online, invoices, payments and a money report. Phase 4: working hours, time off, tasks and performance for the team, and a branded portal where customers book, sign, pay and write. Card payments need a Stripe platform account ([setup](docs/OPERATIONS.md#online-payments)) and haven't been run against a real one yet. See the [phase plan](docs/ARCHITECTURE.md#phase-plan).

## Run it

Needs Node 22+ and PostgreSQL 15+.

```bash
npm install
createuser --login --createrole --pwprompt os_owner
createdb --owner os_owner universal_crm
cp .env.example .env.local        # set the passwords and ENCRYPTION_KEYS
npm run db:migrate                # creates the tables and the four restricted roles
npm run platform:create-admin -- you@agency.com "Your Name"   # prints a one-time link
npm run dev
```

Open the link, set a password, sign in and set up two-step sign-in. The agency console is at `localhost:3000/console`; a workspace called `acme` is at `acme.localhost:3000`.

## Check it

| Command | What it covers |
|---|---|
| `npm test` | Isolation between workspaces, roles, sign-in, customers, leads, jobs, billing, people, the customer portal, configuration, and a check of every table in the database. Needs an empty database named `universal_crm_test` (or `TEST_DATABASE_OWNER_URL`), which it wipes |
| `npm run test:e2e` | The whole journey in a real browser, against a running app and a disposable database |
| `npm run typecheck`, `npm run lint` | Static checks |

CI runs all but the browser journey on every push and pull request.

## Read next

- [Architecture](docs/ARCHITECTURE.md): how isolation works, and how later phases plug in
- [Operations](docs/OPERATIONS.md): deploying, backups, restoring, rotating keys
- [CLAUDE.md](CLAUDE.md): rules for anyone changing the code
