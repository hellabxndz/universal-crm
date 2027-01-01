import Link from "next/link";
import { Field, Form, Select, Submit } from "@/components/form";
import { PageTitle } from "@/components/shell";
import { requirePlatform } from "@/lib/auth/context";
import { rootDomain } from "@/lib/hosts";
import { INDUSTRIES } from "@/lib/platform/service";
import { timezoneOptions } from "@/lib/timezones";
import { newWorkspace } from "../actions";

export default async function NewWorkspacePage() {
  await requirePlatform();
  return (
    <>
      <PageTitle title="New workspace">It starts as a draft. Nobody from the customer can sign in until an administrator opens it.</PageTitle>
      <Form action={newWorkspace} className="max-w-md space-y-5">
        <Field label="Legal business name" name="legalName" required maxLength={160} />
        <Field label="Display name" name="displayName" maxLength={80} hint="What their team sees. Leave blank to use the legal name." />
        <Field label="Address" name="slug" required minLength={3} maxLength={40} autoCapitalize="none" spellCheck={false} hint={`Letters, numbers and hyphens. "acme" becomes acme.${rootDomain()}.`} />
        <Select label="Industry" name="industry" options={Object.entries(INDUSTRIES)} />
        <Select label="Time zone" name="timezone" options={timezoneOptions()} />
        <div className="flex items-center gap-5"><Submit>Create draft</Submit><Link href="/console" className="link">Cancel</Link></div>
      </Form>
    </>
  );
}
