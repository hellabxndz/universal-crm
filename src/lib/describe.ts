import type { EntryKind, Role } from "@/db/schema";
import { ROLE_INFO } from "./permissions";

const role = (r: unknown) => ROLE_INFO[r as Role]?.label ?? "a member";

const lower = (s: unknown) => String(s).replace(/^./, (c) => c.toLowerCase());
const ENTRY: Record<EntryKind, string> = { note: "a note", call: "a phone call", email: "an email", text: "a text message", visit: "a visit" };

const EVENTS: Record<string, (d: Record<string, unknown>) => string> = {
  "auth.signed_in": (d) => (d.second_step === "recovery" ? "signed in with a recovery code" : "signed in"),
  "team.invited": (d) => `invited ${d.email} as ${role(d.role)}`,
  "team.invitation_cancelled": (d) => `cancelled the invitation for ${d.email}`,
  "team.joined": (d) => `joined as ${role(d.role)}`,
  "team.role_changed": (d) => `changed ${d.name} from ${role(d.from)} to ${role(d.role)}`,
  "team.deactivated": (d) => `removed ${d.name}'s access`,
  "team.reactivated": (d) => `restored ${d.name}'s access`,
  "settings.updated": () => "updated the business settings",
  "settings.logo_updated": () => "changed the logo",
  "settings.logo_removed": () => "removed the logo",
  "settings.mfa_rule_changed": (d) => (d.required ? "made two-step sign-in required" : "made two-step sign-in optional"),
  "config.changed": (d) => `${lower(d.summary)} (setup version ${d.version})`,
  "config.restored": (d) => `went back to setup version ${d.version}`,
  "customer.created": (d) => `added customer ${d.name}`,
  "customer.updated": (d) => `edited customer ${d.name}`,
  "customer.archived": (d) => `archived customer ${d.name}`,
  "customer.restored": (d) => `restored customer ${d.name}`,
  "customer.deleted": (d) => `permanently deleted customer ${d.name}`,
  "customer.merged": (d) => `merged customer ${d.other} into ${d.name}`,
  "customer.not_duplicate": (d) => `marked ${d.name} and ${d.other} as different customers`,
  "customer.contact_saved": (d) => `saved a contact for ${d.name}`,
  "customer.contact_removed": (d) => `removed a contact from ${d.name}`,
  "customer.address_saved": (d) => `saved an address for ${d.name}`,
  "customer.address_removed": (d) => `removed an address from ${d.name}`,
  "file.added": (d) => `added the file ${d.file}`,
  "file.deleted": (d) => `deleted the file ${d.file}`,
  "timeline.added": (d) => `logged ${ENTRY[d.kind as EntryKind] ?? "an entry"} for ${d.name}`,
  "timeline.deleted": (d) => `deleted ${ENTRY[d.kind as EntryKind] ?? "an entry"}`,
  "follow_up.added": (d) => `added the follow-up "${d.title}" for ${d.name}`,
  "follow_up.done": (d) => `completed the follow-up "${d.title}"`,
  "follow_up.reopened": (d) => `reopened the follow-up "${d.title}"`,
  "follow_up.deleted": (d) => `deleted the follow-up "${d.title}"`,
  "lead.created": (d) => `added lead ${d.name}`,
  "lead.captured": (d) => `received a lead from ${d.name} through "${d.form}"`,
  "lead.updated": (d) => `edited lead ${d.name}`,
  "lead.moved": (d) => `moved lead ${d.name} to ${d.to}`,
  "lead.linked": (d) => `linked lead ${d.name} to customer ${d.customer}`,
  "lead.won": (d) => `marked lead ${d.name} as won`,
  "lead.lost": (d) => `marked lead ${d.name} as lost: ${lower(d.reason)}`,
  "lead.reopened": (d) => `reopened lead ${d.name}`,
  "lead.deleted": (d) => `deleted lead ${d.name}`,
  "form.created": (d) => `created the website form "${d.name}"`,
  "form.updated": (d) => `edited the website form "${d.name}"`,
  "form.enabled": (d) => `turned on the website form "${d.name}"`,
  "form.disabled": (d) => `turned off the website form "${d.name}"`,
  "workspace.created": () => "created the workspace",
  "workspace.activated": () => "approved and opened the workspace",
  "workspace.suspended": (d) => `made the workspace read-only (notice given ${new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(String(d.notice_on)))}): ${d.reason}`,
  "workspace.restored": () => "restored full access to the workspace",
  "workspace.owner_invited": (d) => `invited ${d.email} as Owner`,
};

export const describeEvent = (action: string, details: Record<string, unknown>) => EVENTS[action]?.(details) ?? action;
