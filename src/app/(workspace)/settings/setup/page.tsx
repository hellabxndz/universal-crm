import type { Metadata } from "next";
import { ConfirmForm } from "@/components/form";
import { SettingsHeader } from "@/components/settings";
import { Section, Tag, when } from "@/components/shell";
import { readerOf, requirePage } from "@/lib/auth/context";
import { listVersions } from "@/lib/modules/config";
import { MODULE_KEYS, MODULES } from "@/lib/modules/registry";
import { restoreSetup, switchFeature } from "../../actions";

export const metadata: Metadata = { title: "Features and versions" };

export default async function SetupPage() {
  const m = await requirePage("config.manage");
  const versions = await listVersions(readerOf(m));
  const edit = m.status === "active";
  return (
    <>
      <SettingsHeader m={m} current="/settings/setup" />
      <Section title="Features" hint="Turning a feature off hides it and stops new activity. Its records are kept.">
        <ul className="-mt-3">
          {MODULE_KEYS.map((k) => {
            const mod = MODULES[k], on = m.config.modules[k].enabled;
            return (
              <li key={k} className="flex items-start justify-between gap-6 border-b border-line py-3">
                <div><p className="font-semibold">{mod.name} {!on && <Tag tone="quiet">Off</Tag>}</p><p className="text-sm text-soft">{mod.description}</p></div>
                {!mod.core && edit && (
                  <ConfirmForm small action={switchFeature.bind(null, k, !on)} trigger={on ? "Turn off" : "Turn on"} title={`Turn ${on ? "off" : "on"} ${mod.name.toLowerCase()}?`}
                    body={on ? "It disappears for everyone, and anything your customers reach through it, like website forms or invoice links, stops working. Nothing is deleted, and turning it back on brings everything back." : "It appears for everyone whose role can use it."} confirm={on ? "Turn off" : "Turn on"} cancel="Cancel" />
                )}
              </li>
            );
          })}
        </ul>
      </Section>
      <Section title="Setup versions" hint="Every change to features, stages, checklists, taxes and other setup is saved as a version. Going back changes the setup only, never your records.">
        <ol className="-mt-3">
          {versions.map((v) => {
            const live = v.version === m.settings.configVersion;
            return (
              <li key={v.version} className="flex items-start justify-between gap-6 border-b border-line py-3">
                <div><p className="font-semibold">{v.version}. {v.summary}</p><p className="text-sm text-soft">{v.source === "setup" ? "Your provider" : (v.who ?? "Former user")}, {when(v.at, m.settings.timezone)}</p></div>
                {live ? <Tag tone="good">In use</Tag> : edit && <ConfirmForm small action={restoreSetup.bind(null, v.version)} trigger="Use this" title={`Go back to version ${v.version}?`} body="Your features, pipeline, checklists, taxes and terms return to how they were then. Your records aren't changed." confirm={`Use version ${v.version}`} cancel="Cancel" />}
              </li>
            );
          })}
        </ol>
        {!versions.length && <p className="text-soft">Nothing has been changed from the starting setup.</p>}
      </Section>
    </>
  );
}
