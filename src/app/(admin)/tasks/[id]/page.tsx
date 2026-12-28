import { notFound } from "next/navigation";
import { TaskDetailView } from "@/components/task-detail-view";
import { requireCan } from "@/lib/auth";
import {
  getReopenConflictInfo,
  getTaskActor,
  getVisibleTaskById,
  listEventCoordinators,
  listTaskEvents,
  listTaskInterests,
  listTaskProfiles,
  listTaskUpdates,
} from "@/lib/tasks-db";

export const metadata = { title: "Task" };

export default async function TaskDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [admin, { id }] = await Promise.all([requireCan("read_tasks"), params]);
  const taskId = Number(id);
  if (!Number.isInteger(taskId) || taskId <= 0) notFound();

  const [task, updates, interests, profiles, coordinators, events] = await Promise.all([
    getVisibleTaskById(taskId),
    listTaskUpdates(taskId),
    listTaskInterests(taskId),
    listTaskProfiles(),
    listEventCoordinators(),
    listTaskEvents(),
  ]);

  if (!task) notFound();

  const [actor, reopenConflict] = await Promise.all([
    getTaskActor(admin.username, admin.role, profiles, coordinators),
    task.status === "cancelled" ? getReopenConflictInfo(taskId) : Promise.resolve({ conflict: false, visibleId: null }),
  ]);

  return (
    <TaskDetailView
      task={task}
      actor={actor}
      profiles={profiles}
      events={events}
      interests={interests}
      updates={updates}
      reopenConflict={reopenConflict}
    />
  );
}
