import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { FOREIGN_KEY_VIOLATION, pgErrorCode, schema } from "@/db";
import { UserError } from "@/lib/errors";
import { text } from "@/lib/input";
import { inModule } from "@/lib/modules/config";
import { can, type Permission } from "@/lib/permissions";
import { peek, removeObject, signDownload, signUpload, storageConfigured } from "@/lib/storage";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { imageType } from "@/lib/workspace/settings";
import { editableCustomer } from "./service";

const { files, users, customers, jobs } = schema;
export const MAX_FILE_BYTES = 25_000_000;
export const objectKey = (tenantId: string, fileId: string) => `${tenantId}/${fileId}`;

const FileInput = z.object({
  name: text("a file name", 200),
  size: z.number().int().min(1, "That file is empty.").max(MAX_FILE_BYTES, "Use files under 25 MB."),
});

/** A file always belongs to a customer. One added on a job belongs to that job's customer too. */
export type FileTarget = { customer: string } | { job: string; phase: "before" | "after" | null };
/** Technicians handle files only on their own jobs, and delete only their own uploads; the database enforces both. */
const handle = (actor: Actor): Permission => (can(actor.role, "customers.edit") ? "customers.edit" : "jobs.work");

/** Step one of an upload: reserves the record and returns a link the browser sends the bytes to. */
export async function startUpload(actor: Actor, to: string | FileTarget, raw: z.input<typeof FileInput>) {
  const input = FileInput.parse(raw);
  const target: FileTarget = typeof to === "string" ? { customer: to } : to;
  if (!storageConfigured()) throw new UserError("File storage isn't connected yet. Ask your provider to turn it on.");
  const { id, stale } = await inModule(actor, "job" in target ? "jobs.work" : "customers.edit", async (tx) => {
    const [job] = "job" in target ? await tx.select({ customerId: jobs.customerId }).from(jobs).where(eq(jobs.id, target.job)) : [];
    if ("job" in target && !job) throw new UserError("That job doesn't exist, or it is no longer assigned to you.");
    const customerId = "job" in target ? job!.customerId : (await editableCustomer(tx, target.customer)).id;
    const stale = await tx.delete(files).where(and(eq(files.status, "pending"), sql`${files.createdAt} < now() - interval '1 day'`)).returning({ id: files.id });
    const [row] = await tx.insert(files).values({ tenantId: actor.tenantId, customerId, ...("job" in target ? { jobId: target.job, phase: target.phase } : {}), uploadedBy: actor.userId, ...input }).returning({ id: files.id });
    return { id: row!.id, stale };
  });
  await deleteObjects(actor.tenantId, stale.map((s) => s.id));
  return { id, url: await signUpload(objectKey(actor.tenantId, id), input.size) };
}

/** Step two: the file only appears on the customer once storage confirms what arrived. */
export async function finishUpload(actor: Actor, id: string) {
  const waiting = await inModule(actor, handle(actor), async (tx) => (await tx.select({ size: files.size }).from(files).where(and(eq(files.id, id), eq(files.status, "pending"), eq(files.uploadedBy, actor.userId))))[0]);
  if (!waiting) throw new UserError("That upload has expired. Choose the file again.");
  const got = await peek(objectKey(actor.tenantId, id));
  if (!got || got.size !== waiting.size) throw new UserError("The file didn't arrive in full. Try again.");
  const previewType = imageType(got.head) ?? (got.head.toString("latin1", 0, 5) === "%PDF-" ? "application/pdf" : null);
  await inModule(actor, handle(actor), async (tx) => {
    const [f] = await tx.update(files).set({ status: "ready", previewType }).where(and(eq(files.id, id), eq(files.status, "pending"))).returning({ name: files.name, customerId: files.customerId });
    if (!f) throw new UserError("That upload has expired. Choose the file again.");
    await writeAudit(tx, actor, "file.added", { entityType: "customer", entityId: f.customerId, details: { file: f.name } });
  });
}

export const listFiles = (actor: Actor, customerId: string) =>
  inModule(actor, "customers.view", (tx) =>
    tx.select({ id: files.id, name: files.name, size: files.size, previewType: files.previewType, sharedAt: files.sharedAt, at: files.createdAt, by: users.name })
      .from(files).leftJoin(users, eq(users.id, files.uploadedBy)).where(and(eq(files.customerId, customerId), eq(files.status, "ready"))).orderBy(desc(files.createdAt)));

export type JobFile = Awaited<ReturnType<typeof listJobFiles>>[number];
export const listJobFiles = (actor: Actor, jobId: string) =>
  inModule(actor, "jobs.view", (tx) =>
    tx.select({ id: files.id, name: files.name, phase: files.phase, size: files.size, previewType: files.previewType, sharedAt: files.sharedAt, uploadedBy: files.uploadedBy })
      .from(files).where(and(eq(files.jobId, jobId), eq(files.status, "ready"))).orderBy(files.createdAt));

/** A link to the file that works for two minutes, or null if this person can't see it. */
export async function fileLink(actor: Actor, id: string) {
  const f = await inModule(actor, can(actor.role, "customers.view") ? "customers.view" : "jobs.view", async (tx) => (await tx.select({ name: files.name, type: files.previewType }).from(files).where(and(eq(files.id, id), eq(files.status, "ready"))))[0]);
  return f && storageConfigured() ? signDownload(objectKey(actor.tenantId, id), f) : null;
}

export async function deleteFile(actor: Actor, id: string) {
  await inModule(actor, handle(actor), async (tx) => {
    const [f] = await tx.delete(files).where(eq(files.id, id)).returning({ name: files.name, customerId: files.customerId }).catch((e) => {
      if (pgErrorCode(e) === FOREIGN_KEY_VIOLATION) throw new UserError("This file was sent to the customer to sign, so it stays on their record.");
      throw e;
    });
    if (!f) throw new UserError("That file was already deleted.");
    const [c] = await tx.select({ name: customers.name }).from(customers).where(eq(customers.id, f.customerId));
    await writeAudit(tx, actor, "file.deleted", { entityType: "customer", entityId: f.customerId, details: { file: f.name, name: c?.name } });
  });
  await deleteObjects(actor.tenantId, [id]);
}

/** Shows a file to the customer in their portal, or takes it back. Files are internal until someone does this. */
export const shareFile = (actor: Actor, id: string, shared: boolean) =>
  inModule(actor, "portal.use", async (tx) => {
    const [f] = await tx.update(files).set({ sharedAt: shared ? new Date() : null }).where(and(eq(files.id, id), eq(files.status, "ready"))).returning({ name: files.name, customerId: files.customerId });
    if (!f) throw new UserError("That file was already deleted.");
    await writeAudit(tx, actor, shared ? "file.shared" : "file.unshared", { entityType: "customer", entityId: f.customerId, details: { file: f.name } });
  });

/** Call after the records are gone for good, never inside the transaction. */
export async function deleteObjects(tenantId: string, ids: string[]) {
  if (ids.length && storageConfigured()) await Promise.all(ids.map((id) => removeObject(objectKey(tenantId, id))));
}
