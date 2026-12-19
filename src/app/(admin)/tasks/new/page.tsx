import Link from "next/link";
import { redirect } from "next/navigation";
import { TaskForm } from "@/components/task-form";
import { requireCan } from "@/lib/auth";
import { canCreateAnyTask } from "@/lib/tasks";
import { getTaskActor, listTaskEvents, listTaskProfiles } from "@/lib/tasks-db";
import { createTaskAction } from "../actions";

export const metadata = { title: "New task" };

export default async function NewTaskPage({
  searchParams,
}: {
  searchParams: Promise<{ event?: string }>;
}) {
  const admin = await requireCan("read_tasks");
  const sp = await searchParams;
  const [actor, profiles, events] = await Promise.all([
    getTaskActor(admin.username),
    listTaskProfiles(),
    listTaskEvents(),
  ]);

  if (!canCreateAnyTask(actor)) {
    redirect(`/tasks?msg=${encodeURIComponent("Only Board, Dept Leads, and Event Coordinators can create tasks.")}`);
  }

  const parsedEv = Number(sp.event);
  const defaultEventId = Number.isInteger(parsedEv) && parsedEv > 0 ? parsedEv : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold">New task</h1>
        <Link href="/tasks" className="text-sm underline underline-offset-4 hover:text-clay-deep">
          Back to Tasks
        </Link>
      </div>
      <div className="border-2 border-ink p-6">
        <TaskForm
          action={createTaskAction}
          actor={actor}
          profiles={profiles}
          events={events}
          defaultEventId={defaultEventId}
          submitLabel="Create task"
          cancelHref="/tasks"
        />
      </div>
    </div>
  );
}
