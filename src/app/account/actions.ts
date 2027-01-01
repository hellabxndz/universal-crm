"use server";

import { revalidatePath } from "next/cache";
import { field, run, type ActionState } from "@/lib/action";
import { platformName } from "@/lib/brand";
import { getHostTenant, getMember, requireSession } from "@/lib/auth/context";
import { beginEnrollment, confirmEnrollment, disableMfa, verifyCode } from "@/lib/auth/mfa";
import { changePassword, checkPassword, endOtherSessions, platformRole } from "@/lib/auth/service";
import { UserError } from "@/lib/errors";
import { enforceLimits } from "@/lib/rate-limit";

const limit = (userId: string) => enforceLimits([`account:${userId}`, 15, 900]);

export async function savePassword(_: ActionState, fd: FormData) {
  return run(async () => {
    const session = await requireSession();
    await limit(session.userId);
    await changePassword(session, field(fd, "current"), field(fd, "next"));
    return { message: "Password changed. Your other devices are signed out." };
  });
}

/** One action for both steps: the password proves it's really them, then a code proves the app works. */
export async function setUpMfa(prev: ActionState, fd: FormData) {
  return run(async () => {
    const session = await requireSession();
    await limit(session.userId);
    if (fd.has("code")) {
      const codes = await confirmEnrollment(session.userId, session.id, field(fd, "code"));
      return { codes };
    }
    await checkPassword(session.userId, field(fd, "password"));
    return { setup: await beginEnrollment(session.userId, session.email, (await getHostTenant())?.name ?? platformName()) };
  }).then((next) => (next?.error && prev?.setup ? { ...next, setup: prev.setup } : next));
}

export async function turnOffMfa(_: ActionState, fd: FormData) {
  return run(async () => {
    const session = await requireSession();
    await limit(session.userId);
    if (await platformRole(session.userId)) throw new UserError("Agency accounts always use two-step sign-in.");
    if ((await getMember())?.settings.requireMfa) throw new UserError("Your workspace requires two-step sign-in.");
    await checkPassword(session.userId, field(fd, "password"));
    if (!(await verifyCode(session.userId, field(fd, "code")))) throw new UserError("That code isn't right, or it was already used.");
    await disableMfa(session.userId);
    revalidatePath("/", "layout");
  });
}

export async function signOutOthers(_: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    const session = await requireSession();
    await endOtherSessions(session.userId, session.id);
    revalidatePath("/account");
  });
}
