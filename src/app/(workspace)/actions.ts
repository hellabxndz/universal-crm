"use server";

import { revalidatePath } from "next/cache";
import { ROLES, type Role } from "@/db/schema";
import { z } from "zod";
import { field, run, type ActionState } from "@/lib/action";
import { requireActor } from "@/lib/auth/context";
import { enforceLimits } from "@/lib/rate-limit";
import { removeLogo, setLogo, setRequireMfa, updateSettings } from "@/lib/workspace/settings";
import { changeRole, deactivate, invite, reactivate, revokeInvitation } from "@/lib/workspace/team";

const role = (fd: FormData): Role => z.enum(ROLES, "Choose a role.").parse(field(fd, "role"));
const uuid = (id: string) => z.uuid().parse(id);
const refresh = () => revalidatePath("/", "layout");

export async function invitePerson(_: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor("team.manage");
    await enforceLimits([`invite:tenant:${actor.tenantId}`, 60, 3600]);
    const email = z.email("Enter a valid email.").parse(field(fd, "email").trim());
    const r = await invite(actor, { email, role: role(fd) });
    refresh();
    return r.emailed ? { message: `Invitation emailed to ${email}.` } : { message: `Send this link to ${email} yourself. It works once, for 7 days.`, link: r.url };
  });
}

export async function cancelInvitation(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await revokeInvitation(await requireActor("team.manage"), uuid(id));
    refresh();
  });
}

export async function saveRole(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await changeRole(await requireActor("team.manage"), uuid(id), role(fd));
    refresh();
  });
}

export async function setAccess(id: string, allow: boolean, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await (allow ? reactivate : deactivate)(await requireActor("team.manage"), uuid(id));
    refresh();
  });
}

export async function saveSettings(_: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor("settings.manage");
    await updateSettings(actor, {
      displayName: field(fd, "displayName"), brandColor: field(fd, "brandColor"), timezone: field(fd, "timezone"),
      supportEmail: field(fd, "supportEmail"), supportPhone: field(fd, "supportPhone"),
    });
    refresh();
    return { message: "Saved." };
  });
}

export async function uploadLogo(_: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor("settings.manage");
    const file = fd.get("logo");
    await setLogo(actor, file instanceof File ? Buffer.from(await file.arrayBuffer()) : Buffer.alloc(0));
    refresh();
    return { message: "Logo updated." };
  });
}

export async function deleteLogo(_: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await removeLogo(await requireActor("settings.manage"));
    refresh();
  });
}

export async function saveMfaRule(required: boolean, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    const actor = await requireActor("settings.security");
    await setRequireMfa(actor, required, actor.member.session.hasMfa);
    refresh();
  });
}
