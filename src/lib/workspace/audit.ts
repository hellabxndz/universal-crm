import "server-only";
import { and, desc, eq, lt } from "drizzle-orm";
import { schema, withTenant, type Tx } from "@/db";
import type { Role } from "@/db/schema";

/** Who is acting, in which workspace. Built only from a verified session (src/lib/auth/context.ts). */
export type Actor = { tenantId: string; userId: string; role: Role; ip: string | null };

const { auditLog, users } = schema;

/** Call inside the same transaction as the change, so neither is saved without the other. */
export const writeAudit = (tx: Tx, actor: Actor, action: string, e: { entityType?: string; entityId?: string; details?: Record<string, unknown> } = {}) =>
  tx.insert(auditLog).values({ tenantId: actor.tenantId, actorUserId: actor.userId, action, ip: actor.ip, ...e });

export const listActivity = (actor: Actor, before?: number, limit = 50, person?: string) =>
  withTenant(actor, (tx) =>
    tx
      .select({ id: auditLog.id, action: auditLog.action, details: auditLog.details, kind: auditLog.actorKind, ip: auditLog.ip, at: auditLog.createdAt, who: users.name })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorUserId))
      .where(and(before ? lt(auditLog.id, before) : undefined, person ? eq(auditLog.actorUserId, person) : undefined))
      .orderBy(desc(auditLog.id))
      .limit(limit),
  );
