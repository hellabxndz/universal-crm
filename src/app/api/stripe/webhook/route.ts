import Stripe from "stripe";
import { handleStripeEvent, stripeConfigured } from "@/lib/billing/stripe";
import { errorFields, log } from "@/lib/log";

/** Stripe reports payments here. Anything without Stripe's valid signature is refused and changes nothing. */
export async function POST(request: Request) {
  if (!stripeConfigured()) return new Response("Not connected", { status: 404 });
  try {
    return Response.json({ result: await handleStripeEvent(await request.text(), request.headers.get("stripe-signature")) });
  } catch (e) {
    if (e instanceof Stripe.errors.StripeSignatureVerificationError) return new Response("Invalid signature", { status: 400 });
    log("error", "stripe.webhook_failed", errorFields(e)); // Stripe sends it again until it gets a 200.
    return new Response("Try again", { status: 500 });
  }
}
