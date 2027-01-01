import type { Metadata } from "next";
import { ConfirmForm, Field, Form, Select, Submit } from "@/components/form";
import { SettingsHeader } from "@/components/settings";
import { Mark, Section } from "@/components/shell";
import { requirePage } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { timezoneOptions } from "@/lib/timezones";
import { deleteLogo, saveMfaRule, saveSettings, uploadLogo } from "../actions";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const m = await requirePage("settings.manage");
  const s = m.settings;
  return (
    <>
      <SettingsHeader m={m} current="/settings" />
      <Section title="Business" hint="The name and color appear across your workspace and on your sign-in page.">
        <Form action={saveSettings} className="max-w-md space-y-5">
          <Field label="Business name" name="displayName" defaultValue={s.displayName} required maxLength={80} />
          <Field label="Brand color" name="brandColor" type="color" defaultValue={s.brandColor} style={{ padding: 4, width: 80 }} />
          <Select label="Time zone" name="timezone" defaultValue={s.timezone} options={timezoneOptions(s.timezone)} />
          <Field label="Contact email" name="supportEmail" type="email" defaultValue={s.supportEmail ?? ""} />
          <Field label="Contact phone" name="supportPhone" type="tel" defaultValue={s.supportPhone ?? ""} maxLength={40} />
          <Submit>Save</Submit>
        </Form>
      </Section>
      <Section title="Logo" hint="PNG, JPEG or WebP, up to 512 KB.">
        <div className="mb-5 flex items-center gap-4">
          <Mark name={s.displayName} logo={m.logo} size={56} />
          {m.logo && <ConfirmForm small action={deleteLogo} trigger="Remove" title="Remove your logo?" body="Your initial is shown in its place." confirm="Remove logo" />}
        </div>
        <Form action={uploadLogo} className="max-w-md space-y-4">
          <input type="file" name="logo" aria-label="Logo image" accept="image/png,image/jpeg,image/webp" required className="block w-full text-sm file:mr-3 file:h-10 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-field file:bg-white file:px-4 file:font-semibold" />
          <Submit className="btn-plain">{m.logo ? "Replace logo" : "Upload logo"}</Submit>
        </Form>
      </Section>
      <Section title="Two-step sign-in" hint="Asks for a code from a phone app as well as the password.">
        <p className="mb-4">{s.requireMfa ? "Everyone has to use it. People without it are asked to set it up before they can do anything else." : "Each person decides for themselves."}</p>
        {can(m.role, "settings.security") ? (
          <ConfirmForm
            action={saveMfaRule.bind(null, !s.requireMfa)}
            trigger={s.requireMfa ? "Make it optional" : "Require it for everyone"}
            title={s.requireMfa ? "Make two-step sign-in optional?" : "Require two-step sign-in?"}
            body={s.requireMfa ? "People keep it on until they turn it off themselves." : "Anyone without it has to set it up the next time they open a page."}
            confirm={s.requireMfa ? "Make it optional" : "Require it"}
          />
        ) : <p className="text-sm text-soft">Only an owner can change this.</p>}
      </Section>
    </>
  );
}
