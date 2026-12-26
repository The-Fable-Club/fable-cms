import { TasksWorkspace } from "@/components/tasks-workspace";
import { requireCan } from "@/lib/auth";
import { defaultTaskTab, parseTaskFilters } from "@/lib/tasks";
import {
  getTaskActor,
  listEventCoordinators,
  listTaskEvents,
  listTaskInterests,
  listTaskProfiles,
  listVisibleTasks,
} from "@/lib/tasks-db";

export const metadata = { title: "Tasks" };

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [admin, params, profiles, coordinators, events, tasks, interests] = await Promise.all([
    requireCan("read_tasks"),
    searchParams,
    listTaskProfiles(),
    listEventCoordinators(),
    listTaskEvents(),
    listVisibleTasks(),
    listTaskInterests(),
  ]);

  const actor = await getTaskActor(admin.username, admin.role, profiles, coordinators);
  const profileMap = new Map(profiles.map((p) => [p.github_username.toLowerCase(), p]));
  const fallbackTab = defaultTaskTab(tasks, actor, profileMap);
  const filters = parseTaskFilters(params, actor, fallbackTab);

  return (
    <TasksWorkspace
      actor={actor}
      profiles={profiles}
      events={events}
      tasks={tasks}
      interests={interests}
      filters={filters}
    />
  );
}
