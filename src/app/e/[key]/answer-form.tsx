"use client";

import { Field, Form, Submit, TextArea } from "@/components/form";
import { SignaturePad } from "@/components/work-client";
import { answer } from "./actions";

export function AnswerForm({ docKey, revision, total }: { docKey: string; revision: number; total: string }) {
  return (
    <>
      <h2 className="mb-4 text-lg font-semibold">Approve this estimate</h2>
      <Form action={answer.bind(null, docKey, revision, true)} className="max-w-xl space-y-5">
        <Field label="Your full name" name="name" required maxLength={160} autoComplete="name" />
        <SignaturePad name="signature" label="Draw your signature, if you like" />
        <p className="text-sm text-soft">By approving, you agree to the work, the {total} total and the terms above. Your name, the time and your internet address are saved with your approval.</p>
        <Submit className="btn-primary max-sm:w-full">Approve estimate</Submit>
      </Form>
      <details className="mt-6">
        <summary className="link cursor-pointer">Decline instead</summary>
        <div className="mt-4">
          <Form action={answer.bind(null, docKey, revision, false)} className="max-w-xl space-y-5">
            <Field label="Your full name" name="name" required maxLength={160} autoComplete="name" />
            <TextArea label="What should be different? (optional)" name="reason" maxLength={1000} />
            <Submit className="btn-plain">Decline estimate</Submit>
          </Form>
        </div>
      </details>
    </>
  );
}
