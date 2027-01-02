# Operations

## Deploying

The app is a standard Next.js server; any Node 22 host works, including Vercel.

1. Create a PostgreSQL 15+ database. The migration user needs `CREATEROLE` and must own the database.
2. Set every variable in `.env.example`. Give the running app the four restricted URLs, **not** `DATABASE_OWNER_URL`. Use a different strong password for each role.
3. Run `npm run db:migrate` from a trusted machine or a separate release job, over a direct connection rather than a transaction pooler. Migrate before releasing the code that needs it.
4. Point `ROOT_DOMAIN` and a wildcard `*.ROOT_DOMAIN` at the app. Without wildcard DNS, set `WORKSPACE_SUBDOMAINS=off`.
5. Run `npm run platform:create-admin` once.
6. Monitor `GET /api/health`. It returns 503 when the database can't be reached.

Client addresses in the activity log and rate limits come from `x-real-ip` or `x-forwarded-for`. The proxy in front of the app must overwrite both, as Vercel does.

## File storage

Customer photos and documents need an S3-compatible bucket. Until the `S3_*` variables are set, the app says storage isn't connected and everything else works.

1. Create a private bucket for this app only, with public access blocked, versioning on and old versions kept 30 days.
2. Create a key that can only read, write and delete objects in that bucket.
3. Allow browsers to upload: a CORS rule with your workspace origins (`https://*.ROOT_DOMAIN` and any custom domains), method `PUT`, header `content-type`.
4. Set the variables in `.env.example` and restart.

## Customer portal

Every workspace has one at `https://<workspace>.ROOT_DOMAIN/portal`. It needs `DATABASE_PORTAL_URL`. When upgrading from a release without it, set that variable and run `npm run db:migrate` before releasing; the new code doesn't start without it.

Customers sign in with a link sent by email, so set the email variables in `.env.example` before businesses use it. Until then the team makes a link on the customer's record and sends it themselves.

## Online payments

Businesses can record cash, checks and transfers without any of this. To let their customers pay invoices by card:

1. In the agency's Stripe account, turn on Connect. Each business opens its own Stripe account from **Settings > Estimates and invoices** and is paid directly.
2. Add a webhook endpoint at `https://ROOT_DOMAIN/api/stripe/webhook` that listens to events on **connected accounts**, with these events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`, `account.updated` and `account.application.deauthorized`.
3. Set `STRIPE_SECRET_KEY` and that endpoint's `STRIPE_WEBHOOK_SECRET`, then restart.
4. Before going live, do all of it in Stripe's test mode on a staging copy: connect an account, pay an invoice, refund it, and check that the invoice follows.

An invoice is marked paid only by Stripe's signed message. If a payment shows in Stripe but not in the app, look for failed deliveries on the webhook and send them again; repeats are harmless. `stripe.payment_unmatched` in the logs means a payment arrived that fits no invoice, and someone should look at it. Refund a card payment in Stripe; the invoice follows.

## Backups

The repository doesn't set up backups; the database host does. Before the first real customer:

- Turn on point-in-time recovery with at least 7 days of history.
- Schedule a daily `pg_dump --format=custom` of the whole database to storage in a different account, kept 30 days.
- Store `ENCRYPTION_KEYS` in a password manager, separately from the backups. Without it, two-step sign-in secrets in a backup can't be read.

Restore into a new database, run `npm run db:migrate` (it also sets the role passwords, which dumps don't include), point a staging copy of the app at it, sign in, then switch over. Rehearse this every quarter.

## Rotating secrets

- **Encryption key:** put a new `v2:…` first in `ENCRYPTION_KEYS` and keep the old one after it. New data uses the first; old data stays readable.
- **Database role passwords:** change them in the four URLs and run `npm run db:migrate`, then restart the app.
- **Everyone's sessions:** `delete from sessions;` as the owner signs every team member out, and `delete from portal_sessions;` every portal customer.

## Common requests

- **Someone can't get a reset email:** `npm run user:reset-link -- person@company.com`, after confirming who they are.
- **An agency employee leaves:** `update platform_staff set disabled_at = now() where user_id = …;` as the owner. Their access ends on the next request.
- **Someone lost their phone and recovery codes:** confirm who they are through a second channel, then delete their row in `user_mfa` as the owner.

## Logs

One JSON object per line on standard output. `level`, `event` and `route` are safe to index. Passwords, tokens and query values are never logged.
