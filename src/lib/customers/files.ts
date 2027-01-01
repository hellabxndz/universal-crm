import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@/db";
import { UserError } from "@/lib/errors";
import { text } from "@/lib/input";
import { inModule } from "@/lib/modules/config";
import { peek, removeObject, signDownload, signUpload, storageConfigured } from "@/lib/storage";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { imageType } from "@/lib/workspace/settings";
import { editableCustomer } from "./service";

const { files, users, customers } = schema;
export const MAX_FILE_BYTES = 25_000_000;
const objectKey = (tenantId: string, fileId: string) => `${tenantId}/${fileId}`;

const FileInput = z.object({
  name: text("a file name", 200),
  size: z.number().int().min(1, "That file is empty.").max(MAX_FILE_BYTES, "Use files under 25 MB."),
});

/** Step one of an upload: reserves the record and returns a link the browser sends the bytes to. */
export async function startUpload(actor: Actor, customerId: string, raw: z.input<typeof FileInput>) {
  const input = FileInput.parse(raw);
  if (!storageConfigured()) throw new UserError("File storage isn't connected yet. Ask your provider to turn it on.");
  const { id, stale } = await inModule(actor, "customers.edit", async (tx) => {
    await editableCustomer(tx, customerId);
    const stale = await tx.delete(files).where(and(eq(files.status, "pending"), sql`${files.createdAt} < now() - interval '1 day'`)).returning({ id: files.id });
    const [row] = await tx.insert(files).values({ tenantId: actor.tenantId, customerId, uploadedBy: actor.userId, ...input }).returning({ id: files.id });
    return { id: row!.id, stale };
  });
  await deleteObjects(actor.tenantId, stale.map((s) => s.id));
  return { id, url: await signUpload(objectKey(actor.tenantId, id), input.size) };
}

/** Step two: the file only appears on the customer once storage confirms what arrived. */
export async function finishUpload(actor: Actor, id: string) {
  const waiting = await inModule(actor, "customers.edit", async (tx) => (await tx.select({ size: files.size }).from(files).where(and(eq(files.id, id), eq(files.status, "pending"), eq(files.uploadedBy, actor.userId))))[0]);
  if (!waiting) throw new UserError("That upload has expired. Choose the file again.");
  const got = await peek(objectKey(actor.tenantId, id));
  if (!got || got.size !== waiting.size) throw new UserError("The file didn't arrive in full. Try again.");
  const previewType = imageType(got.head) ?? (got.head.toString("latin1", 0, 5) === "%PDF-" ? "application/pdf" : null);
  await inModule(actor, "customers.edit", async (tx) => {
    const [f] = await tx.update(files).set({ status: "ready", previewType }).where(and(eq(files.id, id), eq(files.status, "pending"))).returning({ name: files.name, customerId: files.customerId });
    if (!f) throw new UserError("That upload has expired. Choose the file again.");
    await writeAudit(tx, actor, "file.added", { entityType: "customer", entityId: f.customerId, details: { file: f.name } });
  });
}

export const listFiles = (actor: Actor, customerId: string) =>
  inModule(actor, "customers.view", (tx) =>
    tx.select({ id: files.id, name: files.name, size: files.size, previewType: files.previewType, at: files.createdAt, by: users.name })
      .from(files).leftJoin(users, eq(users.id, files.uploadedBy)).where(and(eq(files.customerId, customerId), eq(files.status, "ready"))).orderBy(desc(files.createdAt)));

/** A link to the file that works for two minutes, or null if this person can't see it. */
export async function fileLink(actor: Actor, id: string) {
  const f = await inModule(actor, "customers.view", async (tx) => (await tx.select({ name: files.name, type: files.previewType }).from(files).where(and(eq(files.id, id), eq(files.status, "ready"))))[0]);
  return f && storageConfigured() ? signDownload(objectKey(actor.tenantId, id), f) : null;
}

export async function deleteFile(actor: Actor, id: string) {
  await inModule(actor, "customers.edit", async (tx) => {
    const [f] = await tx.delete(files).where(eq(files.id, id)).returning({ name: files.name, customerId: files.customerId });
    if (!f) throw new UserError("That file was already deleted.");
    const [c] = await tx.select({ name: customers.name }).from(customers).where(eq(customers.id, f.customerId));
    await writeAudit(tx, actor, "file.deleted", { entityType: "customer", entityId: f.customerId, details: { file: f.name, name: c?.name } });
  });
  await deleteObjects(actor.tenantId, [id]);
}

/** Call after the records are gone for good, never inside the transaction. */
export async function deleteObjects(tenantId: string, ids: string[]) {
  if (ids.length && storageConfigured()) await Promise.all(ids.map((id) => removeObject(objectKey(tenantId, id))));
}
