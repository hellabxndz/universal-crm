"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { field, run, type ActionState } from "@/lib/action";
import { requirePlatform } from "@/lib/auth/context";
import { createWorkspace, inviteOwner, setWorkspaceStatus, type WorkspaceInput } from "@/lib/platform/service";

const uuid = (id: string) => z.uuid().parse(id);

export async function newWorkspace(_: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requirePlatform();
    const id = await createWorkspace(actor, {
      legalName: field(fd, "legalName"), displayName: field(fd, "displayName"), slug: field(fd, "slug"),
      industry: field(fd, "industry") as z.input<typeof WorkspaceInput>["industry"], timezone: field(fd, "timezone"),
    });
    redirect(`/console/${id}`);
  });
}

export async function changeStatus(id: string, next: "active" | "suspended", _: ActionState, fd: FormData) {
  return run(async () => {
    await setWorkspaceStatus(await requirePlatform(), uuid(id), next, { reason: field(fd, "reason"), noticeOn: field(fd, "noticeOn") });
    revalidatePath("/console", "layout");
  });
}

export async function sendOwnerInvite(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const email = field(fd, "email").trim();
    const r = await inviteOwner(await requirePlatform(), uuid(id), email);
    revalidatePath(`/console/${id}`);
    return r.emailed ? { message: `Invitation emailed to ${email}.` } : { message: `Send this link to ${email} yourself. It works once, for 7 days.`, link: r.url };
  });
}
