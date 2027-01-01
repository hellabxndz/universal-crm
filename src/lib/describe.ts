import type { Role } from "@/db/schema";
import { ROLE_INFO } from "./permissions";

const role = (r: unknown) => ROLE_INFO[r as Role]?.label ?? "a member";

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
  "workspace.created": () => "created the workspace",
  "workspace.activated": () => "approved and opened the workspace",
  "workspace.suspended": (d) => `made the workspace read-only (notice given ${new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(String(d.notice_on)))}): ${d.reason}`,
  "workspace.restored": () => "restored full access to the workspace",
  "workspace.owner_invited": (d) => `invited ${d.email} as Owner`,
};

export const describeEvent = (action: string, details: Record<string, unknown>) => EVENTS[action]?.(details) ?? action;
