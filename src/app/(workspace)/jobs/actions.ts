"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { field, run, type ActionState } from "@/lib/action";
import { requireActor } from "@/lib/auth/context";
import { UserError } from "@/lib/errors";
import { isId } from "@/lib/input";
import { addChecklist, cancelJob, checkStep, completeJob, createJob, deleteJob, deleteTime, removeStep, reopenJob, saveTime, signOffJob, startWork, stopWork, updateJob } from "@/lib/work/jobs";
import { bookAppointment, cancelAppointment, moveAppointment, updateAppointment, type Booking, type Target } from "@/lib/work/schedule";

const uuid = (id: string) => z.uuid("Reload the page and try again.").parse(id);
const refresh = () => revalidatePath("/", "layout");
const Targets = z.object({ type: z.enum(["job", "customer", "lead"]), id: z.uuid("Choose a customer.") });

const jobFields = (fd: FormData) => ({
  title: field(fd, "title"), addressId: field(fd, "addressId"), scope: field(fd, "scope"), instructions: field(fd, "instructions"), customerInstructions: field(fd, "customerInstructions"), estimatedHours: field(fd, "estimatedHours"),
});

export async function addJob(customerId: string, from: { estimate?: string; request?: string }, _: ActionState, fd: FormData) {
  return run(async () => {
    const id = await createJob(await requireActor("jobs.edit"), uuid(customerId), jobFields(fd), { estimateId: from.estimate && uuid(from.estimate), requestId: from.request && uuid(from.request), checklist: field(fd, "checklist") || undefined });
    refresh();
    redirect(`/jobs/${id}`);
  });
}

export async function editJob(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await updateJob(await requireActor("jobs.edit"), uuid(id), jobFields(fd));
    refresh();
    redirect(`/jobs/${id}`);
  });
}

export async function callOff(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await cancelJob(await requireActor("jobs.edit"), uuid(id), field(fd, "reason"));
    refresh();
  });
}

export async function reopen(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await reopenJob(await requireActor("jobs.edit"), uuid(id));
    refresh();
  });
}

export async function eraseJob(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await deleteJob(await requireActor("jobs.supervise"), uuid(id));
    refresh();
    redirect("/jobs");
  });
}

// -------------------------------------------------------------------------- calendar

const visit = (fd: FormData) => ({ title: field(fd, "title"), notes: field(fd, "notes"), date: field(fd, "date"), time: field(fd, "time"), minutes: field(fd, "minutes"), people: fd.getAll("people").filter((p) => typeof p === "string") });

/** Someone is already busy then: says who and when, and saves nothing until the person decides. */
function outcome(r: Booking, timeZone: string) {
  if (!("conflicts" in r)) return refresh();
  const at = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(d);
  return { conflicts: r.conflicts.map((c) => ("away" in c ? `${c.person}: ${c.away}` : `${c.person}: ${c.title}, ${at(c.startsAt)} to ${at(c.endsAt)}`)) };
}

export async function book(target: Target, _: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor("jobs.edit");
    return outcome(await bookAppointment(actor, Targets.parse(target), visit(fd), field(fd, "anyway") === "1"), actor.member.settings.timezone);
  });
}

/** The same from the calendar, where the customer is chosen on the form. */
export async function bookCustomer(_: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor("jobs.edit");
    const input = visit(fd);
    const r = outcome(await bookAppointment(actor, Targets.parse({ type: "customer", id: field(fd, "customer") }), input, field(fd, "anyway") === "1"), actor.member.settings.timezone);
    if (r) return r;
    redirect(`/schedule?date=${input.date}`);
  });
}

export async function changeVisit(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor("jobs.edit");
    return outcome(await updateAppointment(actor, uuid(id), visit(fd), field(fd, "anyway") === "1"), actor.member.settings.timezone);
  });
}

export async function moveVisit(id: string, to: { date?: string; from?: string | null; to?: string | null }, anyway: boolean): Promise<ActionState> {
  return run(async () => {
    const actor = await requireActor("jobs.edit");
    const Move = z.object({ date: z.string().optional(), from: z.uuid().nullable().optional(), to: z.uuid().nullable().optional() });
    return outcome(await moveAppointment(actor, uuid(id), Move.parse(to), anyway === true), actor.member.settings.timezone);
  });
}

export async function cancelVisit(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await cancelAppointment(await requireActor("jobs.edit"), uuid(id));
    refresh();
  });
}

// ------------------------------------------------------------------------- field work

export async function clockIn(id: string, on: boolean): Promise<ActionState> {
  return run(async () => {
    const actor = await requireActor("jobs.work");
    await (on === true ? startWork : stopWork)(actor, uuid(id));
    refresh();
  });
}

export async function saveTimeOf(jobId: string, entryId: string | null, userId: string | null, _: ActionState, fd: FormData) {
  return run(async () => {
    await saveTime(await requireActor("jobs.work"), uuid(jobId), { date: field(fd, "date"), from: field(fd, "from"), to: field(fd, "to"), userId: userId ?? field(fd, "userId") }, entryId ? uuid(entryId) : undefined);
    refresh();
  });
}

export async function removeTime(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await deleteTime(await requireActor("jobs.supervise"), uuid(id));
    refresh();
  });
}

export async function tickStep(id: string, done: boolean): Promise<ActionState> {
  return run(async () => {
    await checkStep(await requireActor("jobs.work"), uuid(id), done === true);
    refresh();
  });
}

export async function addSteps(jobId: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor("jobs.edit");
    const [step, checklist] = [field(fd, "step"), field(fd, "checklist")];
    if (checklist) await addChecklist(actor, uuid(jobId), { checklist });
    if (step.trim() || !checklist) await addChecklist(actor, uuid(jobId), { step });
    refresh();
  });
}

export async function dropStep(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await removeStep(await requireActor("jobs.edit"), uuid(id));
    refresh();
  });
}

export async function complete(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await completeJob(await requireActor("jobs.work"), uuid(id), { report: field(fd, "report"), signerName: field(fd, "signerName"), signature: field(fd, "signature") }, field(fd, "leaveSteps") === "1");
    refresh();
  });
}

export async function signOff(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await signOffJob(await requireActor("jobs.work"), uuid(id), { signerName: field(fd, "signerName"), signature: field(fd, "signature") });
    refresh();
  });
}

/** Where "Continue" on a customer picker goes. Only to pages of this app that start from a customer. */
export async function startWith(path: "/jobs/new" | "/estimates/new" | "/invoices/new", _: ActionState, fd: FormData) {
  return run(async () => {
    const id = field(fd, "customer");
    if (!isId(id)) throw new UserError("Search for the customer and choose them from the list.");
    redirect(`${z.enum(["/jobs/new", "/estimates/new", "/invoices/new"]).parse(path)}?customer=${id}`);
  });
}
