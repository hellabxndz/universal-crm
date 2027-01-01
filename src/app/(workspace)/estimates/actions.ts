"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { field, run, type ActionState } from "@/lib/action";
import { requireActor } from "@/lib/auth/context";
import { saveCatalogItem, setCatalogArchived } from "@/lib/billing/catalog";
import type { Delivery } from "@/lib/billing/documents";
import { copyEstimate, createEstimate, decideEstimate, deleteEstimate, sendEstimate, updateEstimate, type EstimateInput } from "@/lib/billing/estimates";
import { createInvoice, deleteInvoice, invoiceFromEstimate, recordPayment, refundPayment, remindInvoice, sendInvoice, updateInvoice, voidInvoice, type InvoiceInput } from "@/lib/billing/invoices";

const uuid = (id: string) => z.uuid("Reload the page and try again.").parse(id);
const refresh = () => revalidatePath("/", "layout");
const mail = (fd: FormData) => ({ email: field(fd, "email"), message: field(fd, "message") });
const Who = z.union([z.object({ leadId: z.uuid() }), z.object({ customerId: z.uuid() })]);

/** What the sender sees afterwards: where it went, or the link when it has to be sent by hand. */
const sent = (d: Delivery, to: string) => (d.emailed ? { message: `Emailed to ${to}.` } : { message: `${d.problem ? `The email wasn't sent: ${d.problem.replace(/\.?$/, ".")} ` : ""}Send this link to the customer yourself.`, link: d.url });

export async function addEstimate(who: { leadId: string } | { customerId: string }, input: z.input<typeof EstimateInput>): Promise<ActionState> {
  return run(async () => {
    const id = await createEstimate(await requireActor("estimates.edit"), Who.parse(who), input);
    refresh();
    redirect(`/estimates/${id}`);
  });
}

export async function editEstimate(id: string, input: z.input<typeof EstimateInput>): Promise<ActionState> {
  return run(async () => {
    await updateEstimate(await requireActor("estimates.edit"), uuid(id), input);
    refresh();
    redirect(`/estimates/${id}`);
  });
}

export async function deliverEstimate(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const r = sent(await sendEstimate(await requireActor("estimates.edit"), uuid(id), mail(fd)), field(fd, "email"));
    refresh();
    return r;
  });
}

export async function decide(id: string, approve: boolean, _: ActionState, fd: FormData) {
  return run(async () => {
    await decideEstimate(await requireActor("estimates.edit"), uuid(id), approve === true, { name: field(fd, "name"), note: field(fd, "note") });
    refresh();
  });
}

export async function duplicate(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    const copy = await copyEstimate(await requireActor("estimates.edit"), uuid(id));
    refresh();
    redirect(`/estimates/${copy}/edit`);
  });
}

export async function dropEstimate(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await deleteEstimate(await requireActor("estimates.edit"), uuid(id));
    refresh();
    redirect("/estimates");
  });
}

// ------------------------------------------------------------------ services and prices

export async function saveItem(id: string | null, _: ActionState, fd: FormData) {
  return run(async () => {
    await saveCatalogItem(await requireActor("catalog.manage"), {
      kind: field(fd, "kind") as "service" | "product", name: field(fd, "name"), description: field(fd, "description"), unit: field(fd, "unit"), price: field(fd, "price"), taxable: field(fd, "taxable") === "1",
    }, id ? uuid(id) : undefined);
    refresh();
  });
}

export async function archiveItem(id: string, archived: boolean, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await setCatalogArchived(await requireActor("catalog.manage"), uuid(id), archived === true);
    refresh();
  });
}

// ------------------------------------------------------------------------- invoices

export async function addInvoice(customerId: string, jobId: string | null, input: z.input<typeof InvoiceInput>): Promise<ActionState> {
  return run(async () => {
    const id = await createInvoice(await requireActor("invoices.edit"), uuid(customerId), input, jobId && uuid(jobId));
    refresh();
    redirect(`/invoices/${id}`);
  });
}

export async function billEstimate(estimateId: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    const id = await invoiceFromEstimate(await requireActor("invoices.edit"), uuid(estimateId));
    refresh();
    redirect(`/invoices/${id}`);
  });
}

export async function editInvoice(id: string, input: z.input<typeof InvoiceInput>): Promise<ActionState> {
  return run(async () => {
    await updateInvoice(await requireActor("invoices.edit"), uuid(id), input);
    refresh();
    redirect(`/invoices/${id}`);
  });
}

export async function dropInvoice(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await deleteInvoice(await requireActor("invoices.edit"), uuid(id));
    refresh();
    redirect("/invoices");
  });
}

export async function deliverInvoice(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const r = sent(await sendInvoice(await requireActor("invoices.edit"), uuid(id), mail(fd)), field(fd, "email"));
    refresh();
    return r;
  });
}

export async function remind(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const r = sent(await remindInvoice(await requireActor("invoices.edit"), uuid(id), mail(fd)), field(fd, "email"));
    refresh();
    return r;
  });
}

export async function makeVoid(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await voidInvoice(await requireActor("invoices.edit"), uuid(id), field(fd, "reason"));
    refresh();
  });
}

export async function takePayment(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await recordPayment(await requireActor("payments.record"), uuid(id), { amount: field(fd, "amount"), method: field(fd, "method") as "cash", receivedOn: field(fd, "receivedOn"), reference: field(fd, "reference") });
    refresh();
  });
}

export async function giveRefund(paymentId: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await refundPayment(await requireActor("payments.refund"), uuid(paymentId), { amount: field(fd, "amount"), note: field(fd, "note") });
    refresh();
  });
}
