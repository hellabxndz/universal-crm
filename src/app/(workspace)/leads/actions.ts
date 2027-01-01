"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { field, run, type ActionState } from "@/lib/action";
import { requireActor } from "@/lib/auth/context";
import { createLead, deleteLead, linkLead, loseLead, moveLead, reopenLead, updateLead, winLead } from "@/lib/sales/leads";

const uuid = (id: string) => z.uuid("Reload the page and try again.").parse(id);
const refresh = () => revalidatePath("/", "layout");
const leadFields = (fd: FormData) => ({
  name: field(fd, "name"), email: field(fd, "email"), phone: field(fd, "phone"), address: field(fd, "address"), summary: field(fd, "summary"), details: field(fd, "details"),
  source: field(fd, "source"), value: field(fd, "value"), assignedTo: field(fd, "assignedTo"), referredById: field(fd, "referredById"), customerId: field(fd, "customerId"),
});

export async function addLead(_: ActionState, fd: FormData) {
  return run(async () => {
    const id = await createLead(await requireActor("leads.edit"), { ...leadFields(fd), stage: field(fd, "stage") });
    refresh();
    redirect(`/leads/${id}`);
  });
}

export async function editLead(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await updateLead(await requireActor("leads.edit"), uuid(id), leadFields(fd));
    refresh();
    redirect(`/leads/${id}`);
  });
}

export async function moveTo(id: string, stage: string): Promise<ActionState> {
  return run(async () => {
    await moveLead(await requireActor("leads.edit"), uuid(id), z.string().parse(stage));
    refresh();
  });
}

export async function linkTo(id: string, customerId: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await linkLead(await requireActor("leads.edit"), uuid(id), uuid(customerId));
    refresh();
  });
}

/** Comes back with `matches` and changes nothing when the lead looks like an existing customer. */
export async function win(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const r = await winLead(await requireActor("leads.edit"), uuid(id), { customerId: field(fd, "customerId") || null, createNew: field(fd, "createNew") === "1" });
    if ("matches" in r) return { matches: r.matches };
    refresh();
  });
}

export async function lose(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await loseLead(await requireActor("leads.edit"), uuid(id), { reason: field(fd, "reason"), note: field(fd, "note") });
    refresh();
  });
}

export async function reopen(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await reopenLead(await requireActor("leads.edit"), uuid(id));
    refresh();
  });
}

export async function eraseLead(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await deleteLead(await requireActor("leads.delete"), uuid(id));
    refresh();
    redirect("/leads");
  });
}
