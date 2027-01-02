"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { field, run, type ActionState } from "@/lib/action";
import { getClient } from "@/lib/auth/context";
import { UserError } from "@/lib/errors";
import { clearPortalCookie, getPortal, portalBusiness, requirePortal, setPortalCookie, signInBusiness } from "@/lib/portal/context";
import { answerDocument, askForLink, bookVisit, cancelVisit, enterPortal, leavePortal, peekLink, requestService, sendMessage } from "@/lib/portal/customer";

const uuid = (id: string) => z.uuid("Reload the page and try again.").parse(id);
const refresh = () => revalidatePath("/portal", "layout");
const session = async () => { const { hash, me } = await requirePortal(); return { hash, accountId: me.accountId }; };

export async function requestLink(slug: string | null, _: ActionState, fd: FormData) {
  return run(async () => {
    const business = await signInBusiness(slug ?? undefined);
    if (!business) throw new UserError("Open the sign-in link on the website of the business you're looking for.");
    const send = await askForLink(business, field(fd, "email"), await getClient());
    if (send) after(send);
    return { message: `If ${business.name} has given this email access, a sign-in link is on its way. It works for 30 minutes.` };
  });
}

export async function enter(token: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    const link = await peekLink(token);
    if (link) await portalBusiness(link.tenantId); // 404 at another business's address, before the link is used up
    const s = link && (await enterPortal(token, await getClient()));
    if (!s) throw new UserError("This link was already used or has expired. Ask for a new one.");
    await setPortalCookie(s);
    redirect("/portal");
  });
}

export async function leave() {
  const p = await getPortal();
  if (p) await leavePortal(p.hash);
  await clearPortalCookie();
  redirect("/portal/sign-in");
}

export async function askForWork(_: ActionState, fd: FormData) {
  return run(async () => {
    await requestService(await session(), { details: field(fd, "details"), address: field(fd, "address"), newAddress: field(fd, "newAddress"), preferred: field(fd, "preferred") }, await getClient());
    refresh();
    redirect("/portal?sent=request");
  });
}

export async function write(_: ActionState, fd: FormData) {
  return run(async () => {
    await sendMessage(await session(), field(fd, "body"), await getClient());
    refresh();
  });
}

export async function answerDoc(id: string, sign: boolean, _: ActionState, fd: FormData) {
  return run(async () => {
    try {
      await answerDocument(await session(), uuid(id), sign === true, { name: field(fd, "name"), signature: field(fd, "signature"), reason: field(fd, "reason") }, await getClient());
    } finally {
      refresh(); // Also after a refusal, so the page shows how it stands now.
    }
  });
}

export async function bookTime(type: string, _: ActionState, fd: FormData) {
  return run(async () => {
    try {
      await bookVisit(await session(), { type, start: field(fd, "start"), notes: field(fd, "notes") }, await getClient());
    } finally {
      refresh();
    }
    redirect("/portal?sent=visit");
  });
}

export async function cancelBooked(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await cancelVisit(await session(), uuid(id), await getClient());
    refresh();
  });
}
