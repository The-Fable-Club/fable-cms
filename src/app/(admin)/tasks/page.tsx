import Link from "next/link";
import { requireCan } from "@/lib/auth";
import { can } from "@/lib/roles";
import {
  DEPARTMENTS,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABEL,
  TASK_ROLE_LABEL,
  TASK_STATUSES,
  TASK_STATUS_LABEL,
  canCreateAnyTask,
  hasOversightTabs,
  isOverdue,
  parseTaskFilters,
  safeHttpUrl,
  shortProfileName,
  tasksForTab,
  todayIst,
  type TaskTab,
} from "@/lib/tasks";
import { getTaskActor, listTaskEvents, listTaskProfiles, listVisibleTasks } from "@/lib/tasks-db";
import { OverdueBadge, TaskPriorityBadge, TaskStatusBadge } from "@/components/task-badges";
import { claimTaskAction } from "./actions";

export const metadata = { title: "Tasks" };

const TAB_LABEL: Record<TaskTab, string> = {
  mine: "My Tasks",
  pool: "Open Pool",
  review: "Review Queue",
  buddy: "Buddy Watch",
  all: "All Active",
  history: "History",
};

const selectCls = "mt-1 block h-9 border-2 border-ink bg-paper px-2 text-sm";

function buildTabHref(tab: TaskTab, eventId?: number | "none" | "all"): string {
  const sp = new URLSearchParams({ tab });
  if (eventId && eventId !== "all") sp.set("event", String(eventId));
  return `/tasks?${sp.toString()}`;
}

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const admin = await requireCan("read_tasks");
  const sp = await searchParams;

  const [actor, profiles, events, taskRes] = await Promise.all([
    getTaskActor(admin.username),
    listTaskProfiles(),
    listTaskEvents(),
    listVisibleTasks(),
  ]);

  const profileMap = new Map(profiles.map((p) => [p.github_username.toLowerCase(), p]));
  const eventMap = new Map(events.map((e) => [e.id, e]));
  const filters = parseTaskFilters(sp, actor);
  const today = todayIst();

  const oversight = hasOversightTabs(actor);
  const visibleTabs: TaskTab[] = oversight
    ? ["mine", "pool", "review", "buddy", "all", "history"]
    : ["mine", "pool", "buddy", "history"];

  const counts = Object.fromEntries(
    visibleTabs.map((t) => [
      t,
      tasksForTab(
        taskRes.rows,
        actor,
        { tab: t, dept: "all", status: "all", eventId: "all", person: "", priority: "all", overdue: false, q: "" },
        profileMap,
        today,
      ).length,
    ]),
  ) as Record<TaskTab, number>;

  const rows = tasksForTab(taskRes.rows, actor, filters, profileMap, today);
  const canCreate = canCreateAnyTask(actor);
  const canManageRoster = can(admin.role, "manage_task_team");

  const returnHref = `/tasks?${new URLSearchParams({
    tab: filters.tab,
    ...(filters.dept !== "all" ? { dept: filters.dept } : {}),
    ...(filters.eventId !== "all" ? { event: String(filters.eventId) } : {}),
  }).toString()}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">Tasks</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
            <span className="bg-ink px-1.5 py-0.5 font-mono uppercase tracking-wider text-paper">
              {actor.taskRole === "board"
                ? "Board"
                : `${actor.department ? `${actor.department} · ` : ""}${TASK_ROLE_LABEL[actor.taskRole]}`}
            </span>
            {actor.coordinatedEventIds.length > 0 && (
              <span className="border-2 border-ink px-1.5 py-0.5 font-mono uppercase tracking-wider">
                Event Coord: {actor.coordinatedEventIds.length} event{actor.coordinatedEventIds.length === 1 ? "" : "s"}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {canManageRoster && (
            <Link
              href="/tasks/team"
              className="inline-flex h-11 items-center border-2 border-ink px-4 text-sm font-medium transition-colors hover:bg-paper-raised"
            >
              Team roster
            </Link>
          )}
          {canCreate && (
            <Link
              href={typeof filters.eventId === "number" ? `/tasks/new?event=${filters.eventId}` : "/tasks/new"}
              className="inline-flex h-11 items-center bg-ink px-6 text-sm font-medium text-paper transition-colors hover:bg-clay-deep"
            >
              New task
            </Link>
          )}
        </div>
      </div>

      {sp.msg && (
        <p role="status" className="border-2 border-ink bg-paper-raised p-3 text-sm">
          {sp.msg}
        </p>
      )}
      {taskRes.error && (
        <p role="alert" className="border-2 border-clay-deep p-3 text-sm">
          Could not load tasks: {taskRes.error}
        </p>
      )}

      <nav aria-label="Task views" className="flex flex-wrap gap-2">
        {visibleTabs.map((t) => (
          <Link
            key={t}
            href={buildTabHref(t)}
            aria-current={filters.tab === t ? "page" : undefined}
            className="border-2 border-ink px-3 py-1.5 font-mono text-xs uppercase tracking-wider aria-[current=page]:bg-ink aria-[current=page]:text-paper hover:bg-paper-raised aria-[current=page]:hover:bg-ink"
          >
            {TAB_LABEL[t]} ({counts[t]})
          </Link>
        ))}
      </nav>

      <form method="get" className="flex flex-wrap items-end gap-3 border-2 border-ink bg-paper-raised p-3">
        <input type="hidden" name="tab" value={filters.tab} />
        <label className="block min-w-44 flex-1">
          <span className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Search</span>
          <input
            name="q"
            defaultValue={filters.q}
            placeholder="Title, assignee, buddy…"
            className="mt-1 block h-9 w-full border-2 border-ink bg-paper px-2 text-sm"
          />
        </label>
        <label className="block">
          <span className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Department</span>
          <select name="dept" defaultValue={filters.dept} className={selectCls}>
            <option value="all">All</option>
            <option value="club">Club-wide only</option>
            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Event</span>
          <select name="event" defaultValue={String(filters.eventId)} className={selectCls}>
            <option value="all">All</option>
            <option value="none">No event</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title}
              </option>
            ))}
          </select>
        </label>
        {(filters.tab === "all" || filters.tab === "history") && (
          <label className="block">
            <span className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Person</span>
            <select name="person" defaultValue={filters.person} className={selectCls}>
              <option value="">Anyone</option>
              {profiles.map((p) => (
                <option key={p.github_username} value={p.github_username}>
                  {p.display_name || `@${p.github_username}`}
                </option>
              ))}
            </select>
          </label>
        )}
        {(filters.tab === "all" || filters.tab === "history") && (
          <label className="block">
            <span className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Status</span>
            <select name="status" defaultValue={filters.status} className={selectCls}>
              <option value="all">Any</option>
              {TASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {TASK_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block">
          <span className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Priority</span>
          <select name="priority" defaultValue={filters.priority} className={selectCls}>
            <option value="all">Any</option>
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {TASK_PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
        {filters.tab !== "history" && (
          <label className="flex h-9 items-center gap-2 px-1 text-xs font-medium">
            <input type="checkbox" name="overdue" value="1" defaultChecked={filters.overdue} className="size-4 accent-[var(--color-clay-deep)]" />
            Overdue only
          </label>
        )}
        <button type="submit" className="h-9 bg-ink px-4 text-sm font-medium text-paper hover:bg-clay-deep">
          Filter
        </button>
      </form>

      {rows.length === 0 ? (
        <p className="border-2 border-dashed border-ink/40 p-6 text-sm text-ink/60">
          {filters.tab === "pool"
            ? "No open tasks waiting to be claimed right now."
            : filters.tab === "review"
              ? "No tasks waiting on your review."
              : "No tasks match this view."}
        </p>
      ) : (
        <ul className="divide-y-2 divide-ink border-2 border-ink">
          {rows.map((t) => {
            const ev = t.event_id ? eventMap.get(t.event_id) : null;
            const overdue = isOverdue(t, today);
            const reviewLink = safeHttpUrl(t.review_url);

            return (
              <li key={t.id} className="space-y-2 p-4 hover:bg-paper-raised/60">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <TaskStatusBadge status={t.status} />
                      <TaskPriorityBadge priority={t.priority} />
                      {overdue && <OverdueBadge />}
                      <span className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">
                        {t.department ?? "Club-wide"}
                      </span>
                      {ev && (
                        <span className="bg-ink/10 px-1.5 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider text-ink/80">
                          {ev.title}
                        </span>
                      )}
                    </div>
                    <Link
                      href={`/tasks/${t.id}`}
                      className="block text-base font-semibold underline-offset-4 hover:text-clay-deep hover:underline"
                    >
                      #{t.id} {t.title}
                    </Link>
                    <p className="text-xs text-ink/65">
                      Owner: <strong className="text-ink">{shortProfileName(profileMap, t.assignee)}</strong>
                      {t.buddy && (
                        <>
                          {" · "}Buddy: <strong className="text-ink">{shortProfileName(profileMap, t.buddy)}</strong>
                        </>
                      )}
                      {t.due_date && (
                        <>
                          {" · "}Due <span className={overdue ? "font-semibold text-clay-deep" : ""}>{t.due_date}</span>
                        </>
                      )}
                      {filters.tab === "history" && t.completed_at && (
                        <>
                          {" · "}Closed {new Date(t.completed_at).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" })} by{" "}
                          <strong>{shortProfileName(profileMap, t.completed_by)}</strong>
                        </>
                      )}
                    </p>
                  </div>

                  {filters.tab === "pool" ? (
                    <form action={claimTaskAction}>
                      <input type="hidden" name="task_id" value={t.id} />
                      <input type="hidden" name="return_to" value={returnHref} />
                      <button
                        type="submit"
                        className="h-9 bg-ink px-4 text-sm font-medium text-paper transition-colors hover:bg-clay-deep"
                      >
                        Claim
                      </button>
                    </form>
                  ) : (
                    <Link
                      href={`/tasks/${t.id}`}
                      className="inline-flex h-9 items-center border-2 border-ink px-3 text-xs font-medium hover:bg-ink hover:text-paper"
                    >
                      {filters.tab === "review" ? "Review →" : "Open →"}
                    </Link>
                  )}
                </div>

                {filters.tab === "review" && t.review_note && (
                  <div className="border-l-4 border-clay pl-3 text-xs text-ink/80">
                    <p>{t.review_note}</p>
                    {reviewLink && (
                      <a
                        href={reviewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 inline-block underline underline-offset-2 hover:text-clay-deep"
                      >
                        Open deliverable link ↗
                      </a>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
