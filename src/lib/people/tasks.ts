import "server-only";
import { and, asc, desc, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Tx } from "@/db";
import { ForbiddenError, UserError } from "@/lib/errors";
import { blankToNull, dateOnly, optionalText, text } from "@/lib/input";
import { inModule } from "@/lib/modules/config";
import { can } from "@/lib/permissions";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { assignee } from "@/lib/workspace/people";

const { tasks, users } = schema;
const TaskInput = z.object({ title: text("what to do", 200), details: optionalText("the details", 5000), dueOn: z.preprocess(blankToNull, dateOnly.nullable()), assignedTo: z.uuid("Choose who does it.") });

/** Anyone can give anyone a task. The two of them and managers see it. */
export async function addTask(actor: Actor, raw: z.input<typeof TaskInput>) {
  const input = TaskInput.parse(raw);
  return inModule(actor, "staff.own", async (tx) => {
    const who = await assignee(tx, input.assignedTo, "staff.own");
    const [t] = await tx.insert(tasks).values({ tenantId: actor.tenantId, ...input, createdBy: actor.userId }).returning({ id: tasks.id });
    await writeAudit(tx, actor, "task.added", { entityType: "task", entityId: t!.id, details: { title: input.title, who } });
    return t!.id;
  });
}

const mayChange = (actor: Actor, t: { createdBy: string | null }) => t.createdBy === actor.userId || can(actor.role, "staff.manage");

async function lock(tx: Tx, id: string) {
  const [t] = await tx.select().from(tasks).where(eq(tasks.id, id)).for("update");
  if (!t) throw new UserError("That task was deleted or given to someone else.");
  return t;
}

export async function updateTask(actor: Actor, id: string, raw: z.input<typeof TaskInput>) {
  const input = TaskInput.parse(raw);
  await inModule(actor, "staff.own", async (tx) => {
    const t = await lock(tx, id);
    if (!mayChange(actor, t)) throw new ForbiddenError("Only the person who gave this task or a manager can change it.");
    if (input.assignedTo !== t.assignedTo) await assignee(tx, input.assignedTo, "staff.own");
    await tx.update(tasks).set(input).where(eq(tasks.id, id));
    await writeAudit(tx, actor, "task.updated", { entityType: "task", entityId: id, details: { title: input.title } });
  });
}

export const setTaskDone = (actor: Actor, id: string, done: boolean) =>
  inModule(actor, "staff.own", async (tx) => {
    const t = await lock(tx, id);
    if (!!t.completedAt === done) return;
    await tx.update(tasks).set({ completedAt: done ? new Date() : null, completedBy: done ? actor.userId : null }).where(eq(tasks.id, id));
    await writeAudit(tx, actor, done ? "task.done" : "task.reopened", { entityType: "task", entityId: id, details: { title: t.title } });
  });

export const deleteTask = (actor: Actor, id: string) =>
  inModule(actor, "staff.own", async (tx) => {
    const t = await lock(tx, id);
    if (!mayChange(actor, t)) throw new ForbiddenError("Only the person who gave this task or a manager can delete it.");
    await tx.delete(tasks).where(eq(tasks.id, id));
    await writeAudit(tx, actor, "task.deleted", { entityType: "task", entityId: id, details: { title: t.title } });
  });

export const TASK_VIEWS = ["mine", "given", "everyone", "done"] as const;
export type TaskView = (typeof TASK_VIEWS)[number];
const [doer, giver] = [alias(users, "doer"), alias(users, "giver")];
const row = { id: tasks.id, title: tasks.title, details: tasks.details, dueOn: tasks.dueOn, completedAt: tasks.completedAt, assignedTo: tasks.assignedTo, assignee: doer.name, createdBy: tasks.createdBy, giver: giver.name };
export type Task = Awaited<ReturnType<typeof listTasks>>[number];

/** What a person may see is the database's decision; this only sorts it into lists. */
export const listTasks = (actor: Actor, view: TaskView) =>
  inModule(actor, view === "everyone" ? "staff.manage" : "staff.own", (tx) =>
    tx.select(row).from(tasks).leftJoin(doer, eq(doer.id, tasks.assignedTo)).leftJoin(giver, eq(giver.id, tasks.createdBy))
      .where(and(
        view === "done" ? isNotNull(tasks.completedAt) : isNull(tasks.completedAt),
        view === "mine" ? eq(tasks.assignedTo, actor.userId) : view === "given" ? and(eq(tasks.createdBy, actor.userId), sql`${tasks.assignedTo} is distinct from ${actor.userId}`)
          : view === "done" && !can(actor.role, "staff.manage") ? or(eq(tasks.assignedTo, actor.userId), eq(tasks.createdBy, actor.userId)) : undefined,
      )).orderBy(...(view === "done" ? [desc(tasks.completedAt)] : [sql`${tasks.dueOn} asc nulls last`]), asc(tasks.createdAt), tasks.id).limit(200));

export const tasksDue = (actor: Actor, until: string) =>
  inModule(actor, "staff.own", (tx) =>
    tx.select(row).from(tasks).leftJoin(doer, eq(doer.id, tasks.assignedTo)).leftJoin(giver, eq(giver.id, tasks.createdBy))
      .where(and(isNull(tasks.completedAt), eq(tasks.assignedTo, actor.userId), or(isNull(tasks.dueOn), lte(tasks.dueOn, until)))).orderBy(sql`${tasks.dueOn} asc nulls last`, tasks.createdAt).limit(50));
