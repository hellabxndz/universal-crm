import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { schema, withTenant, type Tx } from "@/db";
import { UserError } from "@/lib/errors";
import { rolesWith, type Permission } from "@/lib/permissions";
import type { Actor } from "./audit";

const { memberships, users } = schema;

/** Active team members whose role lets them do the work, for "assigned to" lists. */
export const listAssignable = (actor: Actor, permission: Permission) =>
  withTenant(actor, (tx) =>
    tx.select({ userId: users.id, name: users.name }).from(memberships).innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.status, "active"), inArray(memberships.role, [...rolesWith(permission)]))).orderBy(users.name));

/** The person's name, or null for nobody. Refuses someone who couldn't open what they're being given. */
export async function assignee(tx: Tx, userId: string | null, permission: Permission) {
  if (!userId) return null;
  const [p] = await tx.select({ name: users.name }).from(memberships).innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), inArray(memberships.role, [...rolesWith(permission)])));
  if (!p) throw new UserError("That person can't be assigned. Choose someone else.");
  return p.name;
}
