import Link from "next/link";
import { TaskImportWorkspace } from "@/components/task-import-workspace";
import { requireCan } from "@/lib/auth";
import { canImportTasks } from "@/lib/tasks";
import {
  getTaskActor,
  listEventCoordinators,
  listTaskEvents,
  listTaskProfiles,
  listVisibleTasks,
} from "@/lib/tasks-db";

export const metadata = { title: "Import Tasks" };

export default async function ImportTasksPage() {
  const [admin, profiles, coordinators, events, existingTasks] = await Promise.all([
    requireCan("read_tasks"),
    listTaskProfiles(),
    listEventCoordinators(),
    listTaskEvents(),
    listVisibleTasks(),
  ]);

  const actor = await getTaskActor(admin.username, admin.role, profiles, coordinators);

  if (!canImportTasks(actor)) {
    return (
      <div className="space-y-4">
        <Link href="/tasks" className="text-sm underline underline-offset-4 hover:text-clay-deep">
          ← Back to Tasks
        </Link>
        <div className="border-2 border-clay-deep bg-paper p-6">
          <h1 className="text-2xl font-semibold">Import Tasks</h1>
          <p className="mt-2 text-sm text-clay-deep">
            Only Board members can mass-import tasks right now.
          </p>
        </div>
      </div>
    );
  }

  return (
    <TaskImportWorkspace
      actor={actor}
      profiles={profiles}
      events={events}
      selectableEvents={events}
      canPickGeneral
      initialDefaultEventId={null}
      existingTasks={existingTasks}
    />
  );
}
