"use client";

import { startTransition, useActionState } from "react";
import { Field, Notice, TextArea } from "@/components/form";
import { sendRequest } from "./actions";

export function RequestForm({ formKey }: { formKey: string }) {
  const [state, submit, pending] = useActionState(sendRequest.bind(null, formKey), null);
  if (state?.ok) return <Notice state={state} />;
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => submit(fd)); }}>
      <Field label="Name" name="name" required maxLength={160} autoComplete="name" />
      <Field label="Phone" name="phone" type="tel" maxLength={40} autoComplete="tel" />
      <Field label="Email" name="email" type="email" autoComplete="email" hint="Enter a phone number, an email, or both." />
      <Field label="Address" name="address" maxLength={400} autoComplete="street-address" />
      <TextArea label="How can we help?" name="details" maxLength={5000} rows={4} />
      <div aria-hidden className="absolute -left-[9999px]"><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <Notice state={state} />
      <button type="submit" className="btn-primary w-full" disabled={pending} aria-busy={pending}>Send request</button>
    </form>
  );
}
