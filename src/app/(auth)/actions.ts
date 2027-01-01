"use server";

import { redirect } from "next/navigation";
import { field, run, type ActionState } from "@/lib/action";
import { clearSessionCookie, getClient, getHostTenant, getSession, setSessionCookie } from "@/lib/auth/context";
import { acceptInvitation, completeMfa, emailResetLink, endSession, normalizeEmail, resetPassword, signIn as startSession, type NewSession } from "@/lib/auth/service";
import { emailConfigured } from "@/lib/email";
import { UserError } from "@/lib/errors";
import { enforceLimits } from "@/lib/rate-limit";

async function begin(next: NewSession) {
  const old = await getSession();
  if (old) await endSession(old.id);
  await setSessionCookie(next);
  redirect(next.mfaPending ? "/login/verify" : "/");
}

export async function signIn(_: ActionState, fd: FormData) {
  return run(async () => {
    const [client, tenant] = [await getClient(), await getHostTenant()];
    const email = normalizeEmail(field(fd, "email"));
    await enforceLimits([`signin:ip:${client.ip}`, 30, 600], [`signin:email:${email}`, 10, 900]);
    await begin(await startSession({ email, password: field(fd, "password"), tenantId: tenant?.id ?? null, client }));
  });
}

export async function verifySecondStep(_: ActionState, fd: FormData) {
  return run(async () => {
    const session = await getSession();
    if (!session?.mfaPending) redirect("/login");
    await enforceLimits([`mfa:${session.userId}`, 8, 900]);
    await setSessionCookie(await completeMfa(session, field(fd, "code"), await getClient()));
    redirect("/");
  });
}

export async function signOut() {
  const session = await getSession();
  if (session) await endSession(session.id);
  await clearSessionCookie();
  redirect("/login");
}

export async function askForReset(_: ActionState, fd: FormData) {
  return run(async () => {
    if (!emailConfigured()) throw new UserError("Reset emails aren't connected yet. Contact your provider for a reset link.");
    const email = normalizeEmail(field(fd, "email"));
    await enforceLimits([`reset:ip:${(await getClient()).ip}`, 10, 3600], [`reset:email:${email}`, 3, 3600]);
    await emailResetLink(email, await getHostTenant());
    return { message: "If that email has an account, a link is on its way. It works for 1 hour." };
  });
}

export async function choosePassword(token: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await enforceLimits([`reset-use:ip:${(await getClient()).ip}`, 20, 3600]);
    await resetPassword(token, field(fd, "password"));
    redirect("/login?reset=1");
  });
}

export async function joinWorkspace(token: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const client = await getClient();
    await enforceLimits([`invite:ip:${client.ip}`, 20, 900]);
    await begin(await acceptInvitation(token, { name: field(fd, "name"), password: field(fd, "password"), client }));
  });
}
