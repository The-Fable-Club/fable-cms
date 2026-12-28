import Link from "next/link";
import { CreateTaskDrawer } from "@/components/create-task-drawer";
import { TaskPoolActions } from "@/components/task-pool-actions";
import { TasksFilterBar } from "@/components/tasks-filter-bar";
import {
  assignableProfilesFor,
  canClaimTask,
  canCreateAnyTask,
  canDirectAssignTask,
  canImportTasks,
  canOpenToClaim,
  canSeeTaskTab,
  canShowInterest,
  EMPTY_TAB_COPY,
  hasAnyTaskFilter,
  hasOversightTabs,
  isOverdue,
  parseTaskFilters,
  shortProfileName,
  TASK_PRIORITY_LABEL,
  TASK_ROLE_LABEL,
  TASK_STATUS_LABEL,
  tasksForTab,
  todayIst,
  type TaskActor,
  type TaskEventSummary,
  type TaskFilters,
  type TaskInterestRow,
  type TaskProfile,
  type TaskRow,
  type TaskTab,
} from "@/lib/tasks";

function PersonTag({ username, profiles }: { username: string; profiles: ReadonlyMap<string, TaskProfile> }) {
  const p = profiles.get(username.toLowerCase());
  const name = p?.display_name?.trim();
  return (
    <span className="font-medium text-ink">
      {name || `@${username}`}
      {name && <span className="ml-1 font-mono text-[0.7rem] font-normal text-ink/50">@{username}</span>}
    </span>
  );
}

const TAB_META: { id: TaskTab; label: string; group: "inbox" | "scope" | "archive" }[] = [
  { id: "review", label: "Needs review", group: "inbox" },
  { id: "mine", label: "My tasks", group: "inbox" },
  { id: "pool", label: "Open pool", group: "inbox" },
  { id: "dept", label: "My dept", group: "scope" },
  { id: "events", label: "My events", group: "scope" },
  { id: "all", label: "All active", group: "scope" },
  { id: "history", label: "History", group: "archive" },
];

function actorScopeSummary(actor: TaskActor, eventsById: ReadonlyMap<number, TaskEventSummary>): string {
  const base =
    actor.taskRole === "board"
      ? "Board · Club-wide oversight"
      : actor.taskRole === "lead" && actor.department
        ? `${actor.department} Lead`
        : actor.department
          ? `${actor.department} Member`
          : "Club Member";
  if (actor.coordinatedEventIds.length === 0) return base;
  const evNames = actor.coordinatedEventIds.map((id) => eventsById.get(id)?.title ?? `Event #${id}`);
  return `${base} · Event coordinator for ${evNames.join(", ")}`;
}

export function TasksWorkspace({
  actor,
  profiles,
  events,
  tasks,
  interests,
  filters,
}: {
  actor: TaskActor;
  profiles: TaskProfile[];
  events: TaskEventSummary[];
  tasks: TaskRow[];
  interests: TaskInterestRow[];
  filters: TaskFilters;
}) {
  const today = todayIst();
  const profileMap = new Map(profiles.map((p) => [p.github_username.toLowerCase(), p]));
  const eventsById = new Map(events.map((e) => [e.id, e]));
  const me = actor.username.toLowerCase();

  const interestsByTask = new Map<number, TaskInterestRow[]>();
  for (const row of interests) {
    if (row.kind !== "assignee") continue;
    const list = interestsByTask.get(row.task_id) ?? [];
    list.push(row);
    interestsByTask.set(row.task_id, list);
  }

  const showOversight = hasOversightTabs(actor);
  const tabs = TAB_META.filter((t) => canSeeTaskTab(actor, t.id));
  const tabCounts = new Map<TaskTab, number>();
  for (const t of tabs) {
    const blankForTab = parseTaskFilters({ tab: t.id }, actor, t.id);
    tabCounts.set(t.id, tasksForTab(tasks, actor, blankForTab, profileMap, today).length);
  }

  const visibleRows = tasksForTab(tasks, actor, filters, profileMap, today);
  const hasActiveFilters = hasAnyTaskFilter(filters);
  const filterKey = JSON.stringify(filters);

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h1 className="text-3xl font-semibold">Tasks</h1>
          <div className="flex flex-wrap items-center gap-2">
            {canImportTasks(actor) && (
              <Link
                href="/tasks/import"
                className="inline-flex h-8 items-center border-2 border-ink bg-paper px-3 text-xs font-medium transition-colors hover:bg-ink hover:text-paper"
              >
                Import tasks
              </Link>
            )}
            <span className="bg-ink/10 px-2 py-1 font-mono text-xs uppercase tracking-wider text-ink">
              {TASK_ROLE_LABEL[actor.taskRole]}
            </span>
          </div>
        </div>
        <p className="text-sm text-ink/70">{actorScopeSummary(actor, eventsById)}</p>
      </div>

      {canCreateAnyTask(actor) && (
        <CreateTaskDrawer actor={actor} profiles={profiles} events={events} />
      )}

      {/* Tabs */}
      <nav aria-label="Task views" className="flex flex-wrap items-center gap-x-1 border-b-2 border-ink">
        {tabs.map((t, idx) => {
          const active = filters.tab === t.id;
          const count = tabCounts.get(t.id) ?? 0;
          const showDivider = idx > 0 && tabs[idx - 1].group !== t.group;
          return (
            <span key={t.id} className="inline-flex items-center">
              {showDivider && <span aria-hidden="true" className="mx-1.5 h-4 w-px bg-ink/25" />}
              <Link
                href={`/tasks?tab=${t.id}`}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap border-b-[3px] -mb-[2px] px-2.5 py-2 text-sm transition-colors ${
                  active
                    ? "border-ink font-semibold text-ink"
                    : "border-transparent font-medium text-ink/70 hover:border-ink/40 hover:text-ink"
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`font-mono text-[0.68rem] tabular-nums ${
                    t.id === "review" && count > 0 && !active
                      ? "bg-clay-deep px-1.5 py-0.5 text-paper"
                      : active
                        ? "text-ink"
                        : "text-ink/50"
                  }`}
                >
                  {count}
                </span>
              </Link>
            </span>
          );
        })}
      </nav>

      {/* Filter bar */}
      <TasksFilterBar
        key={filterKey}
        filters={filters}
        profiles={profiles}
        events={events}
        today={today}
        actorDepartment={actor.department}
      />

      {/* Task list or empty state */}
      {visibleRows.length === 0 ? (
        <div className="border-2 border-dashed border-ink/40 bg-paper-raised p-8 text-center">
          {hasActiveFilters ? (
            <>
              <p className="text-base font-medium">No tasks match those filters.</p>
              <p className="mt-1 text-sm text-ink/60">
                Try clearing a filter or switching tabs to see everything else on your radar.
              </p>
              <Link
                href={`/tasks?tab=${filters.tab}`}
                className="mt-4 inline-flex h-9 items-center border-2 border-ink px-4 text-xs font-medium hover:bg-ink hover:text-paper"
              >
                Clear filters
              </Link>
            </>
          ) : (
            <>
              <p className="text-base font-medium">{EMPTY_TAB_COPY[filters.tab].title}</p>
              <p className="mt-1 text-sm text-ink/60">{EMPTY_TAB_COPY[filters.tab].body}</p>
            </>
          )}
        </div>
      ) : (
        <ul className="space-y-3">
          {visibleRows.map((t) => {
            const overdue = isOverdue(t, today);
            const ev = t.event_id ? eventsById.get(t.event_id) : null;
            const taskInterests = interestsByTask.get(t.id) ?? [];
            const hasShownInterest = taskInterests.some((i) => i.github_username === me);
            const claimableNow = canClaimTask(actor, t);
            const interestAllowed = canShowInterest(actor, t);
            const openToClaimAllowed = canOpenToClaim(actor, t);
            const directAssignAllowed = canDirectAssignTask(actor, t, profileMap);
            const showSuggested =
              t.status === "open" &&
              t.assignee === null &&
              t.suggested_assignee !== null &&
              (openToClaimAllowed || actor.taskRole === "board" || t.created_by.toLowerCase() === me);
            const showInterestedList =
              !t.is_claimable &&
              t.status === "open" &&
              t.assignee === null &&
              (openToClaimAllowed || showOversight) &&
              taskInterests.length > 0;
            const eligibleForQuickAssign =
              t.status === "open" && t.assignee === null && directAssignAllowed
                ? assignableProfilesFor(actor, t.event_id, profiles, t.department)
                : [];

            const isBuddyViewRole = filters.tab === "mine" && t.buddy?.toLowerCase() === me && t.assignee?.toLowerCase() !== me;

            return (
              <li
                key={t.id}
                className="group relative space-y-3 border-2 border-ink bg-paper p-4 transition-colors hover:bg-paper-raised focus-within:z-20"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[0.68rem] uppercase tracking-wider">
                    <span className="text-ink/50">#{t.id}</span>
                    <span
                      className={`px-1.5 py-0.5 ${
                        t.status === "in_review"
                          ? "bg-clay-deep text-paper"
                          : t.status === "done"
                            ? "bg-ink text-paper"
                            : "bg-ink/10 text-ink"
                      }`}
                    >
                      {TASK_STATUS_LABEL[t.status]}
                    </span>
                    {isBuddyViewRole && (
                      <span className="border border-ink/50 bg-paper-raised px-1.5 py-0.5 text-ink">
                        Buddy
                      </span>
                    )}
                    {t.status === "open" && !t.is_claimable && (
                      <span className="border border-dashed border-ink px-1.5 py-0.5 text-ink">Awaiting Dept Triage</span>
                    )}
                    <span
                      className={`px-1.5 py-0.5 ${
                        t.priority === "urgent" || t.priority === "high"
                          ? "bg-clay-deep text-paper"
                          : "bg-ink/10 text-ink/70"
                      }`}
                    >
                      {TASK_PRIORITY_LABEL[t.priority]}
                    </span>
                    <span className="bg-ink/10 px-1.5 py-0.5 text-ink">{t.department ?? "Club-wide"}</span>
                    {ev && (
                      <span className="border border-ink/30 px-1.5 py-0.5 text-ink">
                        {ev.title}
                        {ev.draft ? " (draft)" : ""}
                      </span>
                    )}
                  </div>

                  {t.due_date && (
                    <span
                      className={`font-mono text-xs tabular-nums ${
                        overdue ? "bg-clay-deep px-1.5 py-0.5 font-medium text-paper" : "text-ink/60"
                      }`}
                    >
                      {overdue ? `OVERDUE · ${t.due_date}` : `Due ${t.due_date}`}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold leading-snug">
                      <Link
                        href={`/tasks/${t.id}`}
                        className="after:absolute after:inset-0 group-hover:text-clay-deep focus:outline-none"
                      >
                        {t.title}
                      </Link>
                    </h2>
                    {t.description && (
                      <p className="mt-1 whitespace-pre-wrap text-sm text-ink/75">{t.description}</p>
                    )}
                  </div>
                  <span aria-hidden="true" className="shrink-0 font-mono text-xs uppercase tracking-wider text-ink/50 group-hover:text-clay-deep">
                    Details →
                  </span>
                </div>

                {t.review_note && (
                  <div className="border-l-4 border-ink bg-paper-raised px-3 py-2 text-xs">
                    <span className="font-mono uppercase tracking-wider text-ink/60">Review note: </span>
                    <span>{t.review_note}</span>
                    {t.review_url && (
                      <a
                        href={t.review_url}
                        target="_blank"
                        rel="noreferrer"
                        className="relative z-10 ml-2 underline underline-offset-4 hover:text-clay-deep"
                      >
                        Deliverable link ↗
                      </a>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink/70">
                  <span>
                    Assigned:{" "}
                    {t.assignee ? <PersonTag username={t.assignee} profiles={profileMap} /> : <em>Unassigned</em>}
                  </span>
                  {showSuggested && t.suggested_assignee && (
                    <span>
                      Suggested: <PersonTag username={t.suggested_assignee} profiles={profileMap} />{" "}
                      <em>(awaiting dept lead)</em>
                    </span>
                  )}
                  {t.buddy && (
                    <span>
                      Buddy: <PersonTag username={t.buddy} profiles={profileMap} />
                    </span>
                  )}
                  <span>
                    By: <PersonTag username={t.created_by} profiles={profileMap} />
                  </span>
                  {t.completed_by && (
                    <span>
                      Closed by: <PersonTag username={t.completed_by} profiles={profileMap} />
                    </span>
                  )}
                </div>

                {showInterestedList && (
                  <p className="bg-paper-raised px-2.5 py-1.5 text-xs text-ink/80">
                    <strong>Interested ({taskInterests.length}):</strong>{" "}
                    {taskInterests.map((row, idx) => (
                      <span key={row.id}>
                        {idx > 0 && ", "}
                        <PersonTag username={row.github_username} profiles={profileMap} />
                      </span>
                    ))}
                  </p>
                )}

                {(claimableNow || interestAllowed || openToClaimAllowed || eligibleForQuickAssign.length > 0) && (
                  <div className="relative z-10">
                    <TaskPoolActions
                      taskId={t.id}
                      canClaim={claimableNow}
                      canShowInterest={interestAllowed}
                      hasShownInterest={hasShownInterest}
                      canOpenToClaim={openToClaimAllowed}
                      canQuickAssign={eligibleForQuickAssign.length > 0}
                      eligibleAssignees={eligibleForQuickAssign}
                      suggestedAssignee={directAssignAllowed ? t.suggested_assignee : null}
                      suggestedAssigneeLabel={t.suggested_assignee ? shortProfileName(profileMap, t.suggested_assignee) : null}
                    />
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
