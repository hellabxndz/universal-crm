import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { leaveStripe, openStripe } from "../../actions";
import { ConfirmForm, Form, Select, Submit } from "@/components/form";
import { SettingsHeader } from "@/components/settings";
import { BillingEditor } from "@/components/setup-editors";
import { Section, Tag } from "@/components/shell";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { paymentAccount, refreshStripe, STRIPE_COUNTRIES, stripeConfigured } from "@/lib/billing/stripe";

export const metadata: Metadata = { title: "Estimate and invoice settings" };

export default async function BillingSettingsPage({ searchParams }: { searchParams: Promise<{ stripe?: string }> }) {
  const m = await requirePage("config.manage");
  if (!allowed(m, "invoices.view")) notFound();
  const actor = readerOf(m);
  // Coming back from Stripe: ask whether the account is ready instead of waiting for its message.
  const account = (await searchParams).stripe ? await refreshStripe(actor).catch(() => paymentAccount(actor)) : await paymentAccount(actor);
  const owner = allowed(m, "payments.connect") && m.status === "active";
  return (
    <>
      <SettingsHeader m={m} current="/settings/billing" />
      <Section title="Online payments" hint="Customers pay by card on Stripe's own page, and Stripe pays you directly. Card details never reach this app.">
        {!stripeConfigured() ? <p className="text-soft">Online payments aren&apos;t connected yet. Your provider needs to turn them on first. Until then, customers see your payment instructions and you record what you receive.</p> : (
          <div className="max-w-xl space-y-4">
            {account?.ready ? <p><Tag tone="good">Ready</Tag> Unpaid invoices have a Pay button.</p> : account ? <p><Tag tone="warn">Not finished</Tag> Stripe still needs some details before you can take payments.</p> : <p>Open a Stripe account for your business, or finish one you started. It belongs to you, and Stripe&apos;s fees apply.</p>}
            {!owner && !account?.ready && <p className="text-sm text-soft">Only an owner can connect Stripe.</p>}
            {owner && !account?.ready && (
              <Form action={openStripe} className="flex flex-wrap items-end gap-3">
                {!account ? <div className="w-56"><Select label="Where your business is" name="country" defaultValue="us" options={Object.entries(STRIPE_COUNTRIES)} /></div> : <input type="hidden" name="country" value="us" />}
                <Submit>{account ? "Continue on Stripe" : "Connect Stripe"}</Submit>
              </Form>
            )}
            {owner && account && <ConfirmForm link danger action={leaveStripe} trigger="Disconnect Stripe" title="Disconnect Stripe?" body="Customers can't pay online any more, and payments or refunds made in Stripe after this aren't recorded here. Your Stripe account stays yours." confirm="Disconnect" />}
          </div>
        )}
      </Section>
      <BillingEditor version={m.settings.configVersion ?? 0} initial={m.config.modules.billing.settings} disabled={m.status !== "active"} />
    </>
  );
}
