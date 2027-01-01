"use server";

import { redirect } from "next/navigation";
import { run, type ActionState } from "@/lib/action";
import { checkoutInvoice } from "@/lib/billing/stripe";

/** Sends the customer to Stripe's own payment page. Card details never pass through this app. */
export async function pay(key: string, all: boolean, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => redirect(await checkoutInvoice(key, all === true)));
}
