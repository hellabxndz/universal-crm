import type { Role } from "@/db/schema";

/**
 * What each role may do. Enforced on the server for every action; the database repeats the checks that
 * protect access itself (team, invitations, settings, activity). Later phases add their own entries.
 */
const PERMISSIONS = {
  "team.view": ["owner", "admin", "manager"],
  "team.manage": ["owner", "admin"],
  "settings.manage": ["owner", "admin"],
  "settings.security": ["owner"],
  "activity.view": ["owner", "admin"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export const can = (role: Role, permission: Permission) => (PERMISSIONS[permission] as readonly Role[]).includes(role);

/** Admins manage everyone except owners; only owners manage owners. */
export const canManageRole = (actor: Role, target: Role) => can(actor, "team.manage") && (target !== "owner" || actor === "owner");

export const ROLE_INFO: Record<Role, { label: string; description: string }> = {
  owner: { label: "Owner", description: "Full control, including other owners and security rules" },
  admin: { label: "Administrator", description: "Manages the team, settings and activity log" },
  manager: { label: "Manager", description: "Runs daily work and sees the team" },
  sales: { label: "Salesperson", description: "Works leads, estimates and customers" },
  technician: { label: "Technician", description: "Works assigned jobs in the field" },
  receptionist: { label: "Receptionist", description: "Handles calls, intake and scheduling" },
};
