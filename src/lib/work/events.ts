import "server-only";
import { sql } from "drizzle-orm";
import { schema, type Tx } from "@/db";
import { writeAudit, type Actor } from "@/lib/workspace/audit";

const { workEvents, counters, tenantSettings } = schema;
type Subject = { job: string } | { estimate: string } | { invoice: string };

/** One line in the record's history and one in the activity log, for the same change. */
export async function record(tx: Tx, actor: Actor, s: Subject, action: string, details: Record<string, unknown>) {
  const [type, id] = Object.entries(s)[0] as ["job" | "estimate" | "invoice", string];
  await tx.insert(workEvents).values({ tenantId: actor.tenantId, [`${type}Id`]: id, kind: `${type}.${action}`, details, actorUserId: actor.userId });
  await writeAudit(tx, actor, `${type}.${action}`, { entityType: type, entityId: id, details });
}

const FIRST_NUMBER = 1001;
export async function nextNumber(tx: Tx, actor: Actor, kind: "job" | "estimate" | "invoice") {
  const [r] = await tx.insert(counters).values({ tenantId: actor.tenantId, kind, value: FIRST_NUMBER })
    .onConflictDoUpdate({ target: [counters.tenantId, counters.kind], set: { value: sql`${counters.value} + 1` } }).returning({ n: counters.value });
  return r!.n;
}

/** The workspace's time zone, currency and today's date there. */
export async function workspaceNow(tx: Tx) {
  const [s] = await tx.select({ timezone: tenantSettings.timezone, currency: tenantSettings.currency, name: tenantSettings.displayName, email: tenantSettings.supportEmail, today: sql<string>`(now() at time zone ${tenantSettings.timezone})::date::text` }).from(tenantSettings);
  return s!;
}
