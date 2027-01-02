import type { Metadata } from "next";
import { createTask } from "../team/people-actions";
import { ConfirmForm } from "@/components/form";
import { TaskFields, TaskRow } from "@/components/people";
import { PageTitle, Tabs } from "@/components/shell";
import { allowed, readerOf, requirePage } from "@/lib/auth/context";
import { todayIn } from "@/lib/format";
import { listTasks, TASK_VIEWS, type TaskView } from "@/lib/people/tasks";
import { listAssignable } from "@/lib/workspace/people";

export const metadata: Metadata = { title: "Tasks" };
const LABEL: Record<TaskView, string> = { mine: "For you", given: "You gave others", everyone: "Everyone's", done: "Done" };
const NONE: Record<TaskView, string> = { mine: "Nothing to do. Tasks people give you show up here and on your home page.", given: "You haven't given anyone a task that is still open.", everyone: "No open tasks on the team.", done: "Nothing finished yet." };

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const m = await requirePage("staff.own");
  const manages = allowed(m, "staff.manage");
  const views = TASK_VIEWS.filter((v) => v !== "everyone" || manages);
  const asked = (await searchParams).view;
  const view = views.find((v) => v === asked) ?? "mine";
  const actor = readerOf(m);
  const [rows, people] = await Promise.all([listTasks(actor, view), listAssignable(actor, "staff.own")]);
  const edit = m.status === "active";
  return (
    <>
      <PageTitle title="Tasks" action={edit && <ConfirmForm primary action={createTask} trigger="New task" title="New task" confirm="Add task" cancel="Cancel"><TaskFields people={people} me={actor.userId} /></ConfirmForm>}>Seen by the person who gave it, the person who has it, and managers. Follow-ups on a customer or lead stay with that record.</PageTitle>
      <Tabs label="Tasks" items={views.map((v) => ({ href: v === "mine" ? "/tasks" : `/tasks?view=${v}`, label: LABEL[v], current: v === view }))} />
      {rows.length ? <ul className="divide-y divide-line border-b border-line">{rows.map((t) => <TaskRow key={t.id} t={t} today={todayIn(m.settings.timezone)} me={actor.userId} editable={edit} people={people} manages={manages} />)}</ul> : <p className="text-soft">{NONE[view]}</p>}
    </>
  );
}
