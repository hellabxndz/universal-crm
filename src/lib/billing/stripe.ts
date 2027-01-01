import "server-only";
import { eq, sql } from "drizzle-orm";
import Stripe from "stripe";
import { z } from "zod";
import { schema, unscopedAppDb } from "@/db";
import { ForbiddenError, UserError } from "@/lib/errors";
import { errorFields, log } from "@/lib/log";
import { inModule } from "@/lib/modules/config";
import { enforceLimits } from "@/lib/rate-limit";
import { tenantUrl } from "@/lib/auth/service";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { publicUrl } from "./documents";
import { publicInvoice, type PublicInvoice } from "./public";

/**
 * Online payments through Stripe Connect. Each business has its own Stripe account and is paid directly; the
 * agency's platform key only opens the door. Card details are typed on Stripe's page and never reach this app.
 * A payment counts when Stripe's signed message says so, never because a browser came back.
 */
const { paymentAccounts, tenantSettings } = schema;
/** Where a business can open its account from here. Stripe supports more; add them as customers need them. */
export const STRIPE_COUNTRIES = { us: "United States", ca: "Canada", gb: "United Kingdom", ie: "Ireland", au: "Australia", nz: "New Zealand" } as const;
export const stripeConfigured = () => !!process.env.STRIPE_SECRET_KEY && !!process.env.STRIPE_WEBHOOK_SECRET;

function stripe() {
  if (!stripeConfigured()) throw new UserError("Online payments aren't connected yet. Your provider needs to turn them on.");
  return new Stripe(process.env.STRIPE_SECRET_KEY!, { httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 2, timeout: 15_000 });
}
async function call<T>(fn: (s: Stripe) => Promise<T>): Promise<T> {
  const s = stripe();
  try {
    return await fn(s);
  } catch (e) {
    log("error", "stripe.failed", errorFields(e));
    throw new UserError("Stripe couldn't be reached or refused the request. Try again in a few minutes.");
  }
}

export const paymentAccount = (actor: Actor) =>
  inModule(actor, "invoices.view", async (tx) => (await tx.select({ account: paymentAccounts.accountRef, ready: paymentAccounts.ready }).from(paymentAccounts))[0] ?? null);

const cardsActive = (a: Stripe.V2.Core.Account) => a.configuration?.merchant?.capabilities?.card_payments?.status === "active";

/** Opens the business's own Stripe account, or continues setting it up. Returns Stripe's page for doing that. */
export async function connectStripe(actor: Actor, email: string, country: string) {
  const where = z.enum(Object.keys(STRIPE_COUNTRIES) as [string], "Choose the country your business is in.").parse(country);
  let account = (await inModule(actor, "payments.connect", async (tx) => (await tx.select({ ref: paymentAccounts.accountRef }).from(paymentAccounts))[0]))?.ref;
  if (!account) {
    const [s] = await inModule(actor, "payments.connect", (tx) => tx.select({ name: tenantSettings.displayName }).from(tenantSettings));
    if (!s) throw new ForbiddenError();
    const made = await call((c) => c.v2.core.accounts.create({
      display_name: s.name, contact_email: email, dashboard: "full", identity: { country: where }, metadata: { workspace: actor.tenantId },
      configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
      defaults: { responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } },
    }, { idempotencyKey: `connect-${actor.tenantId}-${where}` }));
    account = made.id;
    await inModule(actor, "payments.connect", async (tx) => {
      const added = await tx.insert(paymentAccounts).values({ tenantId: actor.tenantId, accountRef: made.id }).onConflictDoNothing().returning({ id: paymentAccounts.id });
      if (added.length) await writeAudit(tx, actor, "payments.connect_started", { entityType: "payments" });
    });
  }
  const back = `${await tenantUrl(actor.tenantId)}/settings/billing`;
  return (await call((c) => c.v2.core.accountLinks.create({ account: account!, use_case: { type: "account_onboarding", account_onboarding: { refresh_url: back, return_url: `${back}?stripe=back` } } }))).url;
}

/** Asks Stripe whether the account can take payments yet. */
export async function refreshStripe(actor: Actor) {
  const now = await paymentAccount(actor);
  if (!now || !stripeConfigured()) return now;
  const ready = cardsActive(await call((c) => c.v2.core.accounts.retrieve(now.account, { include: ["configuration.merchant"] })));
  if (ready !== now.ready) await unscopedAppDb().execute(sql`select app.provider_account_status(${now.account}, ${ready})`);
  return { ...now, ready };
}

/** Forgets the account here. It stays the business's own at Stripe, and past payments stay recorded. */
export const disconnectStripe = (actor: Actor) =>
  inModule(actor, "payments.connect", async (tx) => {
    const gone = await tx.delete(paymentAccounts).where(eq(paymentAccounts.tenantId, actor.tenantId)).returning({ id: paymentAccounts.id });
    if (gone.length) await writeAudit(tx, actor, "payments.disconnected", { entityType: "payments" });
  });

/** Whether a customer can be offered a Pay button on this invoice. */
export const canPayOnline = (i: { account: string | null; status: string; total: number; paid: number }) => stripeConfigured() && !!i.account && i.status === "issued" && i.paid < i.total;

/** Everything that has fallen due, or the next installment when nothing has yet. */
export function amountDue(i: PublicInvoice) {
  const open = i.installments.filter((x) => x.open > 0);
  const due = open.filter((x) => x.dueOn <= i.today);
  return (due.length ? due : open.slice(0, 1)).reduce((n, x) => n + x.open, 0);
}

/** Stripe's payment page for what is due now, or for everything that is left. The amount is worked out here, never sent by the browser. */
export async function checkoutInvoice(key: string, all: boolean) {
  const i = await publicInvoice(key);
  if (!i) throw new UserError("This invoice isn't available any more. Contact us and we'll help.");
  if (i.status === "void" || i.paid >= i.total) throw new UserError("There is nothing left to pay on this invoice.");
  if (!canPayOnline(i)) throw new UserError("Online payment isn't available for this invoice. See how to pay below, or contact us.");
  await enforceLimits([`checkout:${key}`, 20, 3600]);
  const cents = all ? i.total - i.paid : amountDue(i);
  const url = await publicUrl(i.tenantId, "i", key);
  const session = await call((c) => c.checkout.sessions.create({
    mode: "payment", success_url: `${url}?paid=1`, cancel_url: url, metadata: { invoice: i.id }, payment_intent_data: { metadata: { invoice: i.id }, description: `Invoice ${i.number}` },
    line_items: [{ quantity: 1, price_data: { currency: i.currency.toLowerCase(), unit_amount: cents, product_data: { name: `Invoice ${i.number}: ${i.title}` } } }],
    ...(i.email ? { custom_text: { submit: { message: `Questions? ${i.email}` } } } : {}),
  }, { stripeAccount: i.account! }));
  if (!session.url) throw new UserError("Stripe didn't return a payment page. Try again.");
  return session.url;
}

const idOf = (v: string | { id: string } | null) => (typeof v === "string" ? v : (v?.id ?? null));

/** A message from Stripe about a business's account. Throws when the signature isn't Stripe's. Safe to receive twice. */
export async function handleStripeEvent(body: string, header: string | null) {
  const event = await stripe().webhooks.constructEventAsync(body, header ?? "", process.env.STRIPE_WEBHOOK_SECRET!);
  const account = event.account;
  // Test-mode messages also reach a live address. They must never mark a real invoice as paid.
  if (!account || event.livemode !== process.env.STRIPE_SECRET_KEY!.includes("_live_")) return "ignored";
  const db = unscopedAppDb();
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const s = event.data.object;
      const [invoice, payment] = [s.metadata?.invoice, idOf(s.payment_intent)];
      // Bank debits complete first and are paid days later; the second message is the one that counts.
      if (s.payment_status !== "paid" || !invoice || !payment || !s.amount_total || !s.currency) return "ignored";
      const [r] = await db.execute<{ r: string }>(sql`select app.record_provider_payment(${account}, ${payment}, ${invoice}::uuid, ${s.amount_total}, ${s.currency}, ${new Date(event.created * 1000).toISOString()}::timestamptz) as r`);
      if (r!.r === "unknown") log("error", "stripe.payment_unmatched", { event: event.id });
      return r!.r;
    }
    case "charge.refunded": {
      const c = event.data.object, payment = idOf(c.payment_intent);
      if (!payment) return "ignored";
      const [r] = await db.execute<{ r: string }>(sql`select app.record_provider_refund(${account}, ${payment}, ${c.amount_refunded}) as r`);
      return r!.r;
    }
    case "account.updated":
      await db.execute(sql`select app.provider_account_status(${account}, ${event.data.object.charges_enabled === true})`);
      return "ok";
    case "account.application.deauthorized":
      await db.execute(sql`select app.provider_account_status(${account}, false)`);
      return "ok";
    default:
      return "ignored";
  }
}
