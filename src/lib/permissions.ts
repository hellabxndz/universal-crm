import type { Role } from "@/db/schema";

/**
 * What each role may do. Enforced on the server for every action; the database repeats the checks that
 * protect access itself (team, invitations, settings, activity) and who reads, writes and deletes business
 * records. Later phases add their own entries; src/lib/modules/registry.ts ties them to features.
 */
const PERMISSIONS = {
  "team.view": ["owner", "admin", "manager"],
  "team.manage": ["owner", "admin"],
  "settings.manage": ["owner", "admin"],
  "settings.security": ["owner"],
  "activity.view": ["owner", "admin"],
  "config.manage": ["owner", "admin"],
  "customers.view": ["owner", "admin", "manager", "sales", "receptionist"],
  "customers.edit": ["owner", "admin", "manager", "sales", "receptionist"],
  "customers.merge": ["owner", "admin", "manager"],
  "customers.delete": ["owner", "admin"],
  "leads.view": ["owner", "admin", "manager", "sales", "receptionist"],
  "leads.edit": ["owner", "admin", "manager", "sales", "receptionist"],
  "leads.delete": ["owner", "admin", "manager"],
  // Technicians reach only the jobs they are assigned to; the database decides which those are.
  "jobs.view": ["owner", "admin", "manager", "sales", "technician", "receptionist"],
  "jobs.work": ["owner", "admin", "manager", "sales", "technician", "receptionist"],
  "jobs.edit": ["owner", "admin", "manager", "sales", "receptionist"],
  "jobs.supervise": ["owner", "admin", "manager"],
  "estimates.view": ["owner", "admin", "manager", "sales", "receptionist"],
  "estimates.edit": ["owner", "admin", "manager", "sales"],
  "invoices.view": ["owner", "admin", "manager", "sales", "receptionist"],
  "invoices.edit": ["owner", "admin", "manager"],
  "payments.record": ["owner", "admin", "manager", "receptionist"],
  "payments.refund": ["owner", "admin", "manager"],
  "payments.connect": ["owner"],
  "catalog.manage": ["owner", "admin", "manager"],
  "finance.view": ["owner", "admin", "manager"],
  // One's own hours, time off and tasks. Managers also see and settle everyone else's.
  "staff.own": ["owner", "admin", "manager", "sales", "technician", "receptionist"],
  "staff.manage": ["owner", "admin", "manager"],
  "portal.use": ["owner", "admin", "manager", "sales", "receptionist"],
  "agreements.send": ["owner", "admin", "manager", "sales"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export const can = (role: Role, permission: Permission) => (PERMISSIONS[permission] as readonly Role[]).includes(role);
export const rolesWith = (permission: Permission): readonly Role[] => PERMISSIONS[permission];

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
