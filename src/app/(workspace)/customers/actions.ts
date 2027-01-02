"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { EntryKind } from "@/db/schema";
import { field, run, type ActionState } from "@/lib/action";
import { allowed, readerOf, requireActor, requireMember } from "@/lib/auth/context";
import { dismissDuplicate, mergeCustomers } from "@/lib/customers/duplicates";
import { deleteFile, finishUpload, shareFile, startUpload, type FileTarget } from "@/lib/customers/files";
import { createCustomer, deleteCustomer, pickCustomers, removePart, savePart, setArchived, updateCustomer, type CustomerInput, type Part } from "@/lib/customers/service";
import { addEntry, addFollowUp, deleteEntry, deleteFollowUp, setFollowUpDone, type NoteSubject, type Subject } from "@/lib/customers/timeline";

const uuid = (id: string) => z.uuid("Reload the page and try again.").parse(id);
const refresh = () => revalidatePath("/", "layout");
const Parts = z.enum(["contact", "address"]);
const Subjects = z.object({ type: z.enum(["customer", "lead"]), id: z.uuid() });
const NoteSubjects = z.object({ type: z.enum(["customer", "lead", "job"]), id: z.uuid() });
const Targets = z.union([z.object({ customer: z.uuid() }), z.object({ job: z.uuid(), phase: z.enum(["before", "after"]).nullable() })]);
/** Technicians add notes and photos to their own jobs, and the database limits them to those. */
const fieldActor = async () => requireActor(allowed(await requireMember(), "customers.edit") ? "customers.edit" : "jobs.work");
const customerFields = (fd: FormData) => ({
  kind: field(fd, "kind") as z.input<typeof CustomerInput>["kind"], name: field(fd, "name"), email: field(fd, "email"), phone: field(fd, "phone"), tags: field(fd, "tags"),
});

export async function addCustomer(_: ActionState, fd: FormData) {
  return run(async () => {
    const r = await createCustomer(await requireActor("customers.edit"), customerFields(fd), field(fd, "notADuplicate") === "1");
    if ("matches" in r) return { matches: r.matches };
    refresh();
    redirect(`/customers/${r.id}`);
  });
}

export async function editCustomer(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await updateCustomer(await requireActor("customers.edit"), uuid(id), customerFields(fd));
    refresh();
    redirect(`/customers/${id}`);
  });
}

export async function archiveCustomer(id: string, archived: boolean, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await setArchived(await requireActor("customers.edit"), uuid(id), archived);
    refresh();
  });
}

export async function eraseCustomer(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await deleteCustomer(await requireActor("customers.delete"), uuid(id));
    refresh();
    redirect("/customers");
  });
}

export async function savePartOf(customerId: string, part: Part, partId: string | null, _: ActionState, fd: FormData) {
  return run(async () => {
    await savePart(await requireActor("customers.edit"), uuid(customerId), Parts.parse(part), Object.fromEntries(fd), partId ? uuid(partId) : undefined);
    refresh();
  });
}

export async function removePartOf(customerId: string, part: Part, partId: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await removePart(await requireActor("customers.edit"), uuid(customerId), Parts.parse(part), uuid(partId));
    refresh();
  });
}

export async function merge(keepId: string, otherId: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await mergeCustomers(await requireActor("customers.merge"), uuid(keepId), uuid(otherId));
    refresh();
  });
}

export async function notDuplicates(a: string, b: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await dismissDuplicate(await requireActor("customers.merge"), uuid(a), uuid(b));
    refresh();
  });
}

/** For the customer picker. Reads only, so it also works while a workspace is read-only. */
export async function searchCustomers(q: string) {
  return pickCustomers(readerOf(await requireMember("customers.view")), z.string().max(200).parse(q));
}

// ------------------------------------------------------- notes, follow-ups and files

export async function logEntry(subject: NoteSubject, _: ActionState, fd: FormData) {
  return run(async () => {
    await addEntry(await fieldActor(), NoteSubjects.parse(subject), {
      kind: field(fd, "kind") as EntryKind, direction: (field(fd, "direction") || null) as "in" | "out" | null, body: field(fd, "body"), on: field(fd, "on"),
    });
    refresh();
  });
}

export async function removeEntry(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await deleteEntry(await fieldActor(), uuid(id));
    refresh();
  });
}

export async function planFollowUp(subject: Subject, _: ActionState, fd: FormData) {
  return run(async () => {
    await addFollowUp(await requireActor("customers.edit"), Subjects.parse(subject), { title: field(fd, "title"), dueOn: field(fd, "dueOn"), assignedTo: field(fd, "assignedTo") });
    refresh();
  });
}

export async function checkFollowUp(id: string, done: boolean): Promise<ActionState> {
  return run(async () => {
    await setFollowUpDone(await requireActor("customers.edit"), uuid(id), done === true);
    refresh();
  });
}

export async function removeFollowUp(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await deleteFollowUp(await requireActor("customers.edit"), uuid(id));
    refresh();
  });
}

export async function beginUpload(to: FileTarget, file: { name: string; size: number }): Promise<{ id: string; url: string } | { error: string }> {
  let started: { id: string; url: string } | undefined;
  const r = await run(async () => {
    started = await startUpload(await fieldActor(), Targets.parse(to), file);
  });
  return started ?? { error: r?.error ?? "Try again." };
}

export async function completeUpload(id: string): Promise<ActionState> {
  return run(async () => {
    await finishUpload(await fieldActor(), uuid(id));
    refresh();
  });
}

export async function showFile(id: string, shared: boolean) {
  await shareFile(await requireActor("portal.use"), uuid(id), shared === true);
  refresh();
}

export async function removeFile(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await deleteFile(await fieldActor(), uuid(id));
    refresh();
  });
}
