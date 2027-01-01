import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ConfirmForm, Field, Form, Submit } from "@/components/form";
import { ConsoleShell, PageTitle, Section, WorkspaceShell, when } from "@/components/shell";
import { getHostTenant, getMember, requireSession } from "@/lib/auth/context";
import { listSessions, platformRole } from "@/lib/auth/service";
import { MfaSetup } from "./mfa-setup";
import { savePassword, signOutOthers, turnOffMfa } from "./actions";

export const metadata: Metadata = { title: "Your account" };

const device = (ua: string | null) => {
  if (!ua) return "Unknown device";
  const os = /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  return browser ? `${browser} on ${os}` : os;
};

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ setup?: string }> }) {
  const session = await requireSession();
  const member = await getMember();
  // Signed in, but no longer allowed at this workspace's address.
  if (!member && (await getHostTenant())) redirect("/login");
  const [sessions, staff] = [await listSessions(session.userId), await platformRole(session.userId)];
  const mustSetUp = !session.hasMfa && ((await searchParams).setup === "required" || !!member?.settings.requireMfa);
  const tz = member?.settings.timezone;

  const body = (
    <>
      <PageTitle title="Your account">{session.name}, {session.email}</PageTitle>
      {mustSetUp && <p role="status" className="mb-8 rounded-md bg-warn-wash px-4 py-3 text-warn">Set up two-step sign-in to continue.</p>}
      <Section title="Two-step sign-in" hint="A code from your phone, as well as your password.">
        {session.hasMfa ? (
          <div className="space-y-4">
            <p>On. You&apos;re asked for a code each time you sign in.</p>
            {!staff && !member?.settings.requireMfa && (
              <ConfirmForm danger action={turnOffMfa} trigger="Turn off" title="Turn off two-step sign-in?" body="Your password alone will be enough to sign in." confirm="Turn off">
                <Field label="Your password" name="password" type="password" autoComplete="current-password" required />
                <Field label="Code from your app, or a recovery code" name="code" autoComplete="one-time-code" required />
              </ConfirmForm>
            )}
          </div>
        ) : <MfaSetup />}
      </Section>
      <Section title="Password" hint="Changing it signs out your other devices.">
        <Form action={savePassword} className="max-w-md space-y-5">
          <input type="hidden" name="username" value={session.email} autoComplete="username" />
          <Field label="Current password" name="current" type="password" autoComplete="current-password" required />
          <Field label="New password" name="next" type="password" autoComplete="new-password" minLength={12} required hint="At least 12 characters. A few unrelated words work well." />
          <Submit>Change password</Submit>
        </Form>
      </Section>
      <Section title="Signed-in devices">
        <ul className="-mt-3 mb-5">
          {sessions.map((s) => (
            <li key={s.id} className="border-b border-line py-3">
              <p className="font-semibold">{device(s.userAgent)}{s.id === session.id && <span className="font-normal text-soft"> (this device)</span>}</p>
              <p className="text-sm text-soft">Last used {when(s.lastSeenAt, tz)}{s.ip && ` from ${s.ip}`}</p>
            </li>
          ))}
        </ul>
        {sessions.length > 1 && <ConfirmForm action={signOutOthers} trigger="Sign out other devices" title="Sign out everywhere else?" body="This device stays signed in." confirm="Sign out others" />}
      </Section>
    </>
  );
  return member ? <WorkspaceShell member={member}>{body}</WorkspaceShell> : staff ? <ConsoleShell person={session.name}>{body}</ConsoleShell> : <main className="mx-auto max-w-4xl px-5 py-10">{body}</main>;
}
