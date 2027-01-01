"use client";

import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { Field, Notice, Submit } from "@/components/form";
import { setUpMfa } from "./actions";

export function MfaSetup() {
  const router = useRouter();
  const [state, submit] = useActionState(setUpMfa, null);
  if (state?.codes)
    return (
      <div className="max-w-md space-y-4">
        <p className="font-semibold">Two-step sign-in is on. Save these recovery codes now.</p>
        <p className="text-soft">Each one signs you in once if you lose your phone. They won&apos;t be shown again.</p>
        <ul className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-md bg-wash p-4 tabular-nums">{state.codes.map((c) => <li key={c}>{c}</li>)}</ul>
        <button type="button" className="btn-primary" onClick={() => router.refresh()}>I&apos;ve saved them</button>
      </div>
    );
  if (state?.setup)
    return (
      <form key="code" action={submit} className="max-w-md space-y-5">
        <p>Scan this with an authenticator app, such as Google Authenticator, 1Password or Microsoft Authenticator.</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- a generated data: image */}
        <img src={state.setup.qr} width={200} height={200} alt="QR code for your authenticator app" />
        <p className="text-sm text-soft">Can&apos;t scan it? Enter this key: <span className="font-semibold break-all text-ink">{state.setup.secret.match(/.{1,4}/g)!.join(" ")}</span></p>
        <Field label="Code from the app" name="code" inputMode="numeric" autoComplete="one-time-code" required />
        <Notice state={state} />
        <Submit>Turn on</Submit>
      </form>
    );
  return (
    <form key="password" action={submit} className="max-w-md space-y-5">
      <Field label="Your password" name="password" type="password" autoComplete="current-password" required hint="Confirm it's you before changing how you sign in." />
      <Notice state={state} />
      <Submit>Set up</Submit>
    </form>
  );
}
