"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { field, run, type ActionState } from "@/lib/action";
import { requireActor } from "@/lib/auth/context";
import { handOver, totalWork } from "@/lib/people/handover";
import { askTimeOff, cancelTimeOff, decideTimeOff, saveProfile, saveWeek } from "@/lib/people/hours";
import { addTask, deleteTask, setTaskDone, updateTask } from "@/lib/people/tasks";

const uuid = (id: string) => z.uuid("Reload the page and try again.").parse(id);
const refresh = () => revalidatePath("/", "layout");

const taskFields = (fd: FormData) => ({ title: field(fd, "title"), details: field(fd, "details"), dueOn: field(fd, "dueOn"), assignedTo: field(fd, "assignedTo") });

export async function createTask(_: ActionState, fd: FormData) {
  return run(async () => {
    await addTask(await requireActor("staff.own"), taskFields(fd));
    refresh();
  });
}

export async function editTask(id: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await updateTask(await requireActor("staff.own"), uuid(id), taskFields(fd));
    refresh();
  });
}

export async function checkTask(id: string, done: boolean): Promise<ActionState> {
  return run(async () => {
    await setTaskDone(await requireActor("staff.own"), uuid(id), done === true);
    refresh();
  });
}

export async function removeTask(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await deleteTask(await requireActor("staff.own"), uuid(id));
    refresh();
  });
}

/** For oneself when `userId` is null. */
export async function requestTimeOff(userId: string | null, _: ActionState, fd: FormData) {
  return run(async () => {
    const actor = await requireActor(userId ? "staff.manage" : "staff.own");
    await askTimeOff(actor, userId ? uuid(userId) : actor.userId, { startsOn: field(fd, "startsOn"), endsOn: field(fd, "endsOn") || field(fd, "startsOn"), note: field(fd, "note") });
    refresh();
  });
}

export async function settleTimeOff(id: string, approve: boolean, _: ActionState, fd: FormData) {
  return run(async () => {
    await decideTimeOff(await requireActor("staff.manage"), uuid(id), approve === true, field(fd, "note"));
    refresh();
  });
}

export async function withdrawTimeOff(id: string, _: ActionState, fd: FormData) {
  void fd;
  return run(async () => {
    await cancelTimeOff(await requireActor("staff.own"), uuid(id));
    refresh();
  });
}

export async function saveDetails(userId: string, _: ActionState, fd: FormData) {
  return run(async () => {
    await saveProfile(await requireActor("staff.manage"), uuid(userId), { title: field(fd, "title"), phone: field(fd, "phone"), startedOn: field(fd, "startedOn"), takesBookings: field(fd, "takesBookings") === "1" });
    refresh();
    return { message: "Saved." };
  });
}

export async function saveHours(userId: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => field(fd, `on-${d}`) === "1");
    await saveWeek(await requireActor("staff.manage"), uuid(userId), days.map((weekday) => ({ weekday, starts: field(fd, `from-${weekday}`), ends: field(fd, `to-${weekday}`) })));
    refresh();
    return { message: days.length ? "Saved." : "Saved. With no working days, bookings aren't checked against their hours." };
  });
}

export async function passOnWork(userId: string, _: ActionState, fd: FormData) {
  return run(async () => {
    const n = totalWork(await handOver(await requireActor("staff.manage"), uuid(userId), z.uuid("Choose who takes it over.").parse(field(fd, "to"))));
    refresh();
    return { message: `${n} ${n === 1 ? "item" : "items"} handed over.` };
  });
}
