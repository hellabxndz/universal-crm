"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { field, run, type ActionState } from "@/lib/action";
import { requireActor } from "@/lib/auth/context";
import { emailConfigured } from "@/lib/email";
import { cancelAgreement, closeRequest, invitePortal, newPortalLink, replyTo, revokePortal, sendAgreement, type PortalLink } from "@/lib/portal/staff";

const uuid = (id: string) => z.uuid("Reload the page and try again.").parse(id);
const refresh = () => revalidatePath("/", "layout");
const linkMessage = (r: PortalLink) => (r.emailed ? { message: `Link emailed to ${r.email}.` } : { message: `Send this link to ${r.email} yourself. It works once, for 7 days.`, link: r.url });

export async function giveAccess(customerId: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const r = await invitePortal(await requireActor("portal.use"), uuid(customerId), { name: field(fd, "name"), email: field(fd, "email") });
    refresh();
    return linkMessage(r);
  });
}

export async function makeNewLink(accountId: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => linkMessage(await newPortalLink(await requireActor("portal.use"), uuid(accountId))));
}

export async function takeAccess(accountId: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await revokePortal(await requireActor("portal.use"), uuid(accountId));
    refresh();
  });
}

export async function reply(customerId: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const reached = await replyTo(await requireActor("portal.use"), uuid(customerId), field(fd, "body"));
    refresh();
    return { message: reached ? "Sent. They were told by email." : emailConfigured() ? "Sent, but the email telling them about it didn't go out. They see it the next time they sign in." : "Sent. Email isn't connected, so they see it the next time they sign in." };
  });
}

export async function turnDown(requestId: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await closeRequest(await requireActor("portal.use"), uuid(requestId), field(fd, "reply"));
    refresh();
  });
}

export async function askToSign(customerId: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const r = await sendAgreement(await requireActor("agreements.send"), uuid(customerId), { title: field(fd, "title"), body: field(fd, "body"), fileId: field(fd, "fileId") });
    refresh();
    redirect(`/customers/${customerId}/documents/${r.id}`);
  });
}

export async function takeBack(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await cancelAgreement(await requireActor("agreements.send"), uuid(id));
    refresh();
  });
}
