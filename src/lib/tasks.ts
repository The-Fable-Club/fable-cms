// Task Manager domain rules, permissions, state transitions, validation and filters.
// Pure module (no database/server imports) so it is unit-tested in tests/tasks.test.ts.
// The database (migration 0023_tasks.sql) enforces these exact same rules via RLS,
// triggers and atomic RPCs; this module mirrors them for UI display and early validation.

import { z } from "zod";
import { DEPARTMENTS, safeHttpUrl } from "@/lib/applications";
import { deriveStatus, type EventStatus } from "@/lib/event-logic";
import { ROLES, type Role } from "@/lib/roles";

export { DEPARTMENTS, safeHttpUrl };
export type Department = (typeof DEPARTMENTS)[number];

/** Divisions tracked in People (`/admins`): club departments plus Board for owners/board admins. */
export const CLUB_DIVISIONS = ["Board", ...DEPARTMENTS] as const;
export type ClubDivision = (typeof CLUB_DIVISIONS)[number];

/** Derived operational tier inside Tasks (computed from CMS role + department). */
export const TASK_ROLES = ["member", "lead", "board"] as const;
export type TaskRole = (typeof TASK_ROLES)[number];

export const TASK_ROLE_LABEL: Record<TaskRole, string> = {
  member: "Member",
  lead: "Dept Lead",
  board: "Board",
};

export function isClubDivision(v: string | null | undefined): v is ClubDivision {
  return typeof v === "string" && (CLUB_DIVISIONS as readonly string[]).includes(v);
}

/** Derives a person's operational Task role from their CMS role and department. */
export function taskRoleFor(cmsRole: Role, department: ClubDivision | null): TaskRole {
  if ((cmsRole === "admin" || cmsRole === "owner") && department === "Board") return "board";
  if ((cmsRole === "admin" || cmsRole === "owner") && department !== null) return "lead";
  return "member";
}

export function actorDepartmentFor(department: ClubDivision | null): Department | null {
  return department && department !== "Board" ? department : null;
}

export const TASK_STATUSES = ["open", "in_progress", "in_review", "done", "cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
  cancelled: "Cancelled",
};

export const ACTIVE_STATUSES: readonly TaskStatus[] = ["open", "in_progress", "in_review"];
export const HISTORY_STATUSES: readonly TaskStatus[] = ["done", "cancelled"];

export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_PRIORITY_LABEL: Record<TaskPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

export const PRIORITY_RANK: Record<TaskPriority, number> = {
  urgent: 4,
  high: 3,
  normal: 2,
  low: 1,
};

export const TASK_UPDATE_KINDS = [
  "note",
  "followup",
  "submit_review",
  "changes_requested",
  "unassigned",
  "released",
  "claimed",
  "assigned",
  "opened_to_claim",
  "closed",
  "cancelled",
  "reopened",
] as const;
export type TaskUpdateKind = (typeof TASK_UPDATE_KINDS)[number];

export const TASK_UPDATE_LABEL: Record<TaskUpdateKind, string> = {
  note: "Note",
  followup: "Follow-up",
  submit_review: "Submitted for review",
  changes_requested: "Changes requested",
  unassigned: "Un-assigned",
  released: "Self-released",
  claimed: "Claimed",
  assigned: "Assigned",
  opened_to_claim: "Opened to claim",
  closed: "Approved & closed",
  cancelled: "Cancelled",
  reopened: "Reopened",
};

export const REVIEW_DECISIONS = ["approve", "request_changes", "unassign", "cancel", "reopen"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export const TASK_TABS = ["review", "mine", "pool", "dept", "events", "all", "history"] as const;
export type TaskTab = (typeof TASK_TABS)[number];

export const MAX_EVENT_COORDINATORS = 2;

export type TaskProfile = {
  github_username: string;
  display_name: string;
  cms_role: Role;
  department: ClubDivision | null;
  task_role: TaskRole;
  updated_by?: string | null;
  updated_at?: string;
};

export type EventCoordinator = {
  id: number;
  event_id: number;
  github_username: string;
  assigned_by: string;
  assigned_at: string;
};

export type TaskInterestKind = "assignee" | "buddy";

export type TaskInterestRow = {
  id: number;
  task_id: number;
  github_username: string;
  kind: TaskInterestKind;
  created_at: string;
};

export const EVENT_GROUPS = ["open", "drafts", "completed"] as const;
export type EventGroup = (typeof EVENT_GROUPS)[number];

export const EVENT_GROUP_LABEL: Record<EventGroup, string> = {
  open: "Open",
  drafts: "Drafts",
  completed: "Completed",
};

export type TaskEventSummary = {
  id: number;
  slug: string;
  title: string;
  draft?: boolean;
  status_override?: EventStatus | null;
  date_mode?: "exact" | "month" | "text" | "tba";
  start_date?: string | null;
  end_date?: string | null;
  date_month?: string | null;
  date_text?: string | null;
};

export const EMPTY_TAB_COPY: Record<TaskTab, { title: string; body: string }> = {
  review: {
    title: "Woohoo, no tasks waiting to be reviewed!",
    body: "Everyone's submissions are already checked. Grab a coffee while things stay green.",
  },
  mine: {
    title: "Your queue is crystal clear!",
    body: "Nothing assigned to you or queued for your buddy follow-up right now — check the Open pool if you want a job.",
  },
  pool: {
    title: "The pool is spotless!",
    body: "No open tasks or department triage requests waiting to be picked up right now.",
  },
  dept: {
    title: "All clear in your department!",
    body: "No open, in-progress, or review tasks for your team right now.",
  },
  events: {
    title: "No active tasks on your events!",
    body: "Everything across your coordinated events is wrapped up — create a task above whenever something new kicks off.",
  },
  all: {
    title: "Zero active tasks across the club!",
    body: "No open, in-progress, or review tasks right now — create one above whenever work kicks off.",
  },
  history: {
    title: "Nothing in the trophy cabinet yet!",
    body: "Completed and cancelled tasks will land here automatically once work gets wrapped up.",
  },
};

export type TaskRow = {
  id: number;
  title: string;
  description: string;
  department: Department | null;
  assignee: string | null;
  suggested_assignee: string | null;
  buddy: string | null;
  ever_assignees: string[];
  is_claimable: boolean;
  event_id: number | null;
  status: TaskStatus;
  priority: TaskPriority;
  due_date: string | null;
  review_note: string | null;
  review_url: string | null;
  created_by: string;
  claimed_at: string | null;
  review_submitted_at: string | null;
  completed_at: string | null;
  completed_by: string | null;
  created_at: string;
  updated_at: string;
};

export type TaskUpdateRow = {
  id: number;
  task_id: number;
  author: string;
  kind: TaskUpdateKind;
  body: string;
  link: string | null;
  created_at: string;
};

/** Operational identity for evaluating Task Manager rules (separate from CMS Role!). */
export type TaskActor = {
  username: string;
  taskRole: TaskRole;
  department: Department | null;
  coordinatedEventIds: readonly number[];
};

export function isDepartment(v: string | null | undefined): v is Department {
  return typeof v === "string" && (DEPARTMENTS as readonly string[]).includes(v);
}

export function isTaskRole(v: string | null | undefined): v is TaskRole {
  return typeof v === "string" && (TASK_ROLES as readonly string[]).includes(v);
}

export function isTaskStatus(v: string | null | undefined): v is TaskStatus {
  return typeof v === "string" && (TASK_STATUSES as readonly string[]).includes(v);
}

export function isTaskPriority(v: string | null | undefined): v is TaskPriority {
  return typeof v === "string" && (TASK_PRIORITIES as readonly string[]).includes(v);
}

export const isHistoryStatus = (status: TaskStatus): boolean => status === "done" || status === "cancelled";
export const isActiveStatus = (status: TaskStatus): boolean => !isHistoryStatus(status);
export const isTaskImmutable = (status: TaskStatus): boolean => status === "done";

export function shortProfileName(profiles: ReadonlyMap<string, TaskProfile>, username: string | null | undefined): string {
  if (!username) return "Unassigned";
  const p = profiles.get(username.toLowerCase());
  return p?.display_name?.trim() || `@${username.toLowerCase()}`;
}

export function isCoordinatorFor(actor: TaskActor, eventId: number | null | undefined): boolean {
  return eventId !== null && eventId !== undefined && actor.coordinatedEventIds.includes(eventId);
}

export function canCreateAnyTask(actor: TaskActor): boolean {
  return actor.taskRole === "board" || actor.taskRole === "lead" || actor.coordinatedEventIds.length > 0;
}

export function canImportTasks(actor: TaskActor): boolean {
  return actor.taskRole === "board";
}

export function hasOversightTabs(actor: TaskActor): boolean {
  return actor.taskRole === "board" || actor.taskRole === "lead" || actor.coordinatedEventIds.length > 0;
}

export function canSeeTaskTab(actor: TaskActor, tab: TaskTab): boolean {
  switch (tab) {
    case "mine":
    case "pool":
    case "history":
      return true;
    case "review":
      return hasOversightTabs(actor);
    case "dept":
      return actor.taskRole === "lead" && actor.department !== null;
    case "events":
      return actor.coordinatedEventIds.length > 0;
    case "all":
      return actor.taskRole === "board" || actor.taskRole === "lead";
  }
}

/** Visibility rule mirroring `tasks` SELECT RLS in migration 0023. */
export function canViewTask(actor: TaskActor, task: TaskRow): boolean {
  if (actor.taskRole === "board" || actor.taskRole === "lead") return true;
  if (isCoordinatorFor(actor, task.event_id)) return true;
  const me = actor.username.toLowerCase();
  if (task.buddy?.toLowerCase() === me) return true;

  if (isHistoryStatus(task.status)) {
    return (
      task.assignee?.toLowerCase() === me ||
      task.ever_assignees.some((u) => u.toLowerCase() === me)
    );
  }

  if (task.assignee?.toLowerCase() === me) return true;
  if (task.assignee === null) {
    if (task.department === null) return true;
    if (actor.department !== null && task.department === actor.department) return true;
  }
  return false;
}

export function canCreateTask(
  actor: TaskActor,
  input: { eventId: number | null; department: Department | null; assignee: string | null },
  profiles: ReadonlyMap<string, TaskProfile>,
): { ok: true } | { ok: false; message: string } {
  const canCross = actor.taskRole === "board" || isCoordinatorFor(actor, input.eventId);
  const isLead = actor.taskRole === "lead";
  if (!canCross && !isLead) {
    return { ok: false, message: "Only Board, Dept Leads, and Event Coordinators (for their event) can create tasks." };
  }
  if (!input.assignee) return { ok: true };

  const target = input.assignee.toLowerCase();
  const targetDept = profiles.get(target)?.department ?? null;
  if (input.department !== null) {
    if (targetDept !== input.department) {
      return { ok: false, message: "When a department is selected, the assignee must belong to that department." };
    }
    return { ok: true };
  }

  if (canCross) return { ok: true };
  if (target === actor.username.toLowerCase() || (actor.department && targetDept === actor.department)) {
    return { ok: true };
  }
  return {
    ok: false,
    message: "Dept leads can only assign club-wide tasks directly to themselves or members of their own department. Pick a target department or leave it open.",
  };
}

/** Whether `actor` can manage (edit metadata, assign, review, close, un-assign, cancel) an ACTIVE task. */
export function canManageTask(
  actor: TaskActor,
  task: TaskRow,
  profiles: ReadonlyMap<string, TaskProfile>,
): boolean {
  if (!isActiveStatus(task.status)) return false;
  if (actor.taskRole === "board") return true;
  if (isCoordinatorFor(actor, task.event_id)) return true;

  if (actor.taskRole === "lead") {
    const me = actor.username.toLowerCase();
    // A dept lead cannot close/manage a task assigned to THEM by someone else (creator/Board must review & close it).
    if (task.assignee?.toLowerCase() === me && task.created_by.toLowerCase() !== me) {
      return false;
    }
    if (task.created_by.toLowerCase() === me) return true;
    if (actor.department && task.assignee === null && task.department === actor.department) return true;
    if (actor.department && task.assignee) {
      const assigneeDept = profiles.get(task.assignee.toLowerCase())?.department;
      if (assigneeDept === actor.department) return true;
    }
  }
  return false;
}

export function normalizeTaskTitle(title: string): string {
  return title.replace(/\u00a0/g, " ").trim().replace(/\s+/g, " ");
}

/**
 * Finds the earliest non-cancelled task matching a cancelled task on
 * `(event_id, normalized_title, due_date, department)` with overlapping/unassigned assignee,
 * matching `public.reopen_conflict_task_id` in migration 0024.
 */
export function findReopenConflictTask(
  task: TaskRow,
  allTasks: readonly TaskRow[],
): TaskRow | null {
  if (task.status !== "cancelled") return null;
  const norm = normalizeTaskTitle(task.title).toLowerCase();
  const cancelledAssignee = task.assignee?.toLowerCase() ?? null;
  let best: TaskRow | null = null;
  for (const t2 of allTasks) {
    if (t2.id === task.id || t2.status === "cancelled") continue;
    if (normalizeTaskTitle(t2.title).toLowerCase() !== norm) continue;
    if ((t2.due_date ?? null) !== (task.due_date ?? null)) continue;
    if ((t2.department ?? null) !== (task.department ?? null)) continue;
    if ((t2.event_id ?? null) !== (task.event_id ?? null)) continue;
    const otherPerson = (t2.assignee ?? t2.suggested_assignee)?.toLowerCase() ?? null;
    const matchesAssignee =
      cancelledAssignee === null ||
      otherPerson === null ||
      otherPerson === cancelledAssignee ||
      t2.ever_assignees.some((u) => u.toLowerCase() === cancelledAssignee);
    if (!matchesAssignee) continue;
    if (!best || t2.id < best.id) best = t2;
  }
  return best;
}

/** Whether `actor` can reopen a `cancelled` task back to `open`. */
export function canReopenTask(
  actor: TaskActor,
  task: TaskRow,
  profiles: ReadonlyMap<string, TaskProfile>,
  opts?: { allTasks?: readonly TaskRow[]; hasConflict?: boolean },
): boolean {
  if (task.status !== "cancelled") return false;
  if (opts?.hasConflict) return false;
  if (opts?.allTasks && findReopenConflictTask(task, opts.allTasks) !== null) return false;
  if (actor.taskRole === "board") return true;
  if (isCoordinatorFor(actor, task.event_id)) return true;
  const me = actor.username.toLowerCase();
  if (task.created_by.toLowerCase() === me) return true;
  if (task.completed_by?.toLowerCase() === me) return true;
  if (actor.taskRole === "lead" && actor.department) {
    if (task.department === actor.department) return true;
    if (task.assignee && profiles.get(task.assignee.toLowerCase())?.department === actor.department) {
      return true;
    }
  }
  return false;
}

/** Cross-department pick by a non-coordinator Dept Lead enters triage as a suggestion for the target Dept Lead. */
export function canSuggestCrossDept(
  actor: TaskActor,
  eventId: number | null,
  department: Department | null,
): boolean {
  if (actor.taskRole !== "lead" || isCoordinatorFor(actor, eventId)) return false;
  return department !== null && department !== actor.department;
}

/** Whether `actor` can directly set `assignee` (vs suggesting for another dept's triage). */
export function canDirectAssignTask(
  actor: TaskActor,
  task: Pick<TaskRow, "status" | "department" | "assignee" | "created_by" | "event_id">,
  profiles: ReadonlyMap<string, TaskProfile>,
): boolean {
  if (!canManageTask(actor, task as TaskRow, profiles)) return false;
  if (actor.taskRole === "board" || isCoordinatorFor(actor, task.event_id)) return true;
  if (actor.taskRole !== "lead") return false;
  if (task.department !== null) return actor.department === task.department;
  return true;
}

export function canAssignOnTask(
  actor: TaskActor,
  task: TaskRow,
  nextAssignee: string | null,
  profiles: ReadonlyMap<string, TaskProfile>,
  nextDepartment: Department | null = task.department,
): { ok: true } | { ok: false; message: string } {
  if (!canManageTask(actor, task, profiles)) {
    return { ok: false, message: "You don't have permission to manage this task." };
  }
  if (!nextAssignee) return { ok: true };
  const target = nextAssignee.toLowerCase();
  const targetDept = profiles.get(target)?.department ?? null;
  if (nextDepartment !== null) {
    if (targetDept !== nextDepartment) {
      return { ok: false, message: "When a department is selected, the assignee must belong to that department." };
    }
    if (
      canSuggestCrossDept(actor, task.event_id, nextDepartment) &&
      (task.assignee === null || target !== task.assignee.toLowerCase() || nextDepartment !== task.department)
    ) {
      return { ok: false, message: "Only that department's lead, the event coordinator, or Board can approve and assign this task." };
    }
    return { ok: true };
  }
  if (actor.taskRole === "board" || isCoordinatorFor(actor, task.event_id)) return { ok: true };
  if (target === actor.username.toLowerCase()) return { ok: true };
  if (actor.department && targetDept === actor.department) return { ok: true };
  return { ok: false, message: "Dept leads can only assign club-wide tasks directly to themselves or members of their own department." };
}

/** Anyone assigned a task by someone else cannot change their own buddy (unless event coordinator for that event). */
export function canChangeBuddy(
  actor: TaskActor,
  task: Pick<TaskRow, "assignee" | "created_by" | "status" | "event_id">,
): boolean {
  if (!isActiveStatus(task.status)) return false;
  if (isCoordinatorFor(actor, task.event_id)) return true;
  const me = actor.username.toLowerCase();
  if (task.assignee?.toLowerCase() === me && task.created_by.toLowerCase() !== me) {
    return false;
  }
  return true;
}

/** Eligible to click "Show interest" to become buddy while an active task has no buddy (anyone viewing who isn't already the assignee). */
export function canShowBuddyInterest(actor: TaskActor, task: Pick<TaskRow, "status" | "buddy" | "assignee">): boolean {
  if (!isActiveStatus(task.status) || task.buddy !== null) return false;
  return task.assignee?.toLowerCase() !== actor.username.toLowerCase();
}

/** Eligible to click "Show interest" while a dept task awaits Lead triage (`is_claimable = false`): only members of that dept. */
export function canShowInterest(actor: TaskActor, task: TaskRow): boolean {
  if (task.status !== "open" || task.assignee !== null || task.is_claimable || task.department === null) return false;
  return actor.taskRole === "member" && actor.department !== null && task.department === actor.department;
}

/** Eligible to open a dept-triaged open task so anyone in that dept can claim it (target Dept Lead or Event Coordinator only). */
export function canOpenToClaim(actor: TaskActor, task: TaskRow): boolean {
  if (task.status !== "open" || task.assignee !== null || task.is_claimable || task.department === null) return false;
  if (isCoordinatorFor(actor, task.event_id)) return true;
  return actor.taskRole === "lead" && actor.department !== null && task.department === actor.department;
}

/** Whether `actor` can claim this open task (first-come, first-serve — requires `is_claimable = true`). */
export function canClaimTask(actor: TaskActor, task: TaskRow): boolean {
  if (task.status !== "open" || task.assignee !== null || !task.is_claimable) return false;
  if (task.department === null) return true;
  if (isCoordinatorFor(actor, task.event_id)) return true;
  return actor.department !== null && task.department === actor.department;
}

export function canSubmitForReview(actor: TaskActor, task: TaskRow): boolean {
  return task.status === "in_progress" && task.assignee?.toLowerCase() === actor.username.toLowerCase();
}

export function canReleaseTask(actor: TaskActor, task: TaskRow): boolean {
  return task.status === "in_progress" && task.assignee?.toLowerCase() === actor.username.toLowerCase();
}

export function allowedReviewDecisions(
  actor: TaskActor,
  task: TaskRow,
  profiles: ReadonlyMap<string, TaskProfile>,
  opts?: { allTasks?: readonly TaskRow[]; hasConflict?: boolean },
): ReviewDecision[] {
  if (task.status === "cancelled") {
    return canReopenTask(actor, task, profiles, opts) ? ["reopen"] : [];
  }
  if (!canManageTask(actor, task, profiles)) return [];
  if (task.status === "open") return ["cancel"];
  if (task.status === "in_progress") return ["approve", "unassign", "cancel"];
  if (task.status === "in_review") return ["approve", "request_changes", "unassign", "cancel"];
  return [];
}

export function canAddTaskNote(
  actor: TaskActor,
  task: TaskRow,
  profiles: ReadonlyMap<string, TaskProfile>,
): boolean {
  if (!isActiveStatus(task.status)) return false;
  const me = actor.username.toLowerCase();
  if (task.assignee?.toLowerCase() === me) return true;
  if (task.buddy?.toLowerCase() === me) return true;
  if (canManageTask(actor, task, profiles)) return true;
  return false;
}

export function assignableProfilesFor(
  actor: TaskActor,
  eventId: number | null,
  profiles: readonly TaskProfile[],
  department: Department | null = null,
): TaskProfile[] {
  const canAssignCrossDept = actor.taskRole === "board" || isCoordinatorFor(actor, eventId);
  const isLead = actor.taskRole === "lead";
  if (!canAssignCrossDept && !isLead) return [];

  return profiles.filter((p) => {
    // When a specific department is picked, include ONLY that department's members & leads (leads can cross-assign to a selected dept's people too).
    if (department !== null) return p.department === department;
    if (canAssignCrossDept) return true;
    return (
      p.github_username.toLowerCase() === actor.username.toLowerCase() ||
      (actor.department !== null && p.department === actor.department)
    );
  });
}

export function todayIst(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

/** Classifies an event into Open (upcoming / ongoing / undated live), Drafts, or Completed. */
export function eventGroupFor(ev: TaskEventSummary, today = todayIst()): EventGroup {
  if (ev.draft) return "drafts";
  const override = ev.status_override ?? null;
  if (override === "past") return "completed";
  if (override === "active" || override === "upcoming") return "open";

  const mode = ev.date_mode ?? "tba";
  let status: EventStatus;
  if (mode === "exact" && ev.start_date) {
    status = deriveStatus({ mode: "exact", start: ev.start_date, end: ev.end_date ?? null }, today, override);
  } else if (mode === "month" && ev.date_month) {
    status = deriveStatus({ mode: "month", month: ev.date_month }, today, override);
  } else if (mode === "text") {
    status = deriveStatus(
      { mode: "text", text: ev.date_text?.trim() || "TBA", month: ev.date_month ?? null, place: ev.start_date ?? null },
      today,
      override,
    );
  } else {
    status = deriveStatus({ mode: "tba", place: ev.start_date ?? null }, today, override);
  }
  return status === "past" ? "completed" : "open";
}

export function groupTaskEvents(
  events: readonly TaskEventSummary[],
  today = todayIst(),
): Record<EventGroup, TaskEventSummary[]> {
  const grouped: Record<EventGroup, TaskEventSummary[]> = { open: [], drafts: [], completed: [] };
  for (const ev of events) {
    grouped[eventGroupFor(ev, today)].push(ev);
  }
  return grouped;
}

export function isOverdue(task: Pick<TaskRow, "due_date" | "status">, today = todayIst()): boolean {
  if (!task.due_date || isHistoryStatus(task.status)) return false;
  return task.due_date < today;
}

export function sortTasks(tasks: readonly TaskRow[], today = todayIst()): TaskRow[] {
  return [...tasks].sort((a, b) => {
    const aOver = isOverdue(a, today) ? 1 : 0;
    const bOver = isOverdue(b, today) ? 1 : 0;
    if (aOver !== bOver) return bOver - aOver;

    if (a.due_date && b.due_date && a.due_date !== b.due_date) {
      return a.due_date < b.due_date ? -1 : 1;
    }
    if (a.due_date && !b.due_date) return -1;
    if (!a.due_date && b.due_date) return 1;

    if (PRIORITY_RANK[a.priority] !== PRIORITY_RANK[b.priority]) {
      return PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
    }
    return b.id - a.id;
  });
}

export function sortHistory(tasks: readonly TaskRow[]): TaskRow[] {
  return [...tasks].sort((a, b) => {
    const at = a.completed_at ?? a.updated_at;
    const bt = b.completed_at ?? b.updated_at;
    return bt.localeCompare(at) || b.id - a.id;
  });
}

export type DeptFilterValue = Department | "club";
export type EventFilterValue = number | "none";

export type TaskFilters = {
  tab: TaskTab;
  depts: DeptFilterValue[];
  statuses: TaskStatus[];
  events: EventFilterValue[];
  persons: string[];
  priorities: TaskPriority[];
  overdue: boolean;
  q: string;
};

export function countAdvancedTaskFilters(filters: Pick<TaskFilters, "priorities" | "statuses" | "persons" | "overdue">): number {
  return (
    filters.priorities.length +
    filters.statuses.length +
    filters.persons.length +
    (filters.overdue ? 1 : 0)
  );
}

export function hasAnyTaskFilter(filters: TaskFilters): boolean {
  return (
    filters.q !== "" ||
    filters.depts.length > 0 ||
    filters.events.length > 0 ||
    countAdvancedTaskFilters(filters) > 0
  );
}

export type DashboardTaskSummary = {
  myActiveCount: number;
  needsReviewCount: number | null;
  overdueCount: number;
  overdueLabel: string;
  overdueHref: string;
};

/** Computes role-appropriate Task counts & deep links for the Dashboard (`/`) without duplicating filter rules. */
export function dashboardTaskSummary(
  allVisible: readonly TaskRow[],
  actor: TaskActor,
  profiles: ReadonlyMap<string, TaskProfile>,
  today = todayIst(),
): DashboardTaskSummary {
  const myActiveCount = tasksForTab(allVisible, actor, parseTaskFilters({ tab: "mine" }, actor, "mine"), profiles, today).length;
  const needsReviewCount = hasOversightTabs(actor)
    ? tasksForTab(allVisible, actor, parseTaskFilters({ tab: "review" }, actor, "review"), profiles, today).length
    : null;

  const overdueScope: { tab: TaskTab; label: string } =
    actor.taskRole === "board"
      ? { tab: "all", label: "Club overdue" }
      : actor.taskRole === "lead" && actor.department !== null
        ? { tab: "dept", label: "Dept overdue" }
        : actor.coordinatedEventIds.length > 0
          ? { tab: "events", label: "Event overdue" }
          : { tab: "mine", label: "Overdue" };

  const overdueCount = tasksForTab(
    allVisible,
    actor,
    { ...parseTaskFilters({ tab: overdueScope.tab }, actor, overdueScope.tab), overdue: true },
    profiles,
    today,
  ).length;

  return {
    myActiveCount,
    needsReviewCount,
    overdueCount,
    overdueLabel: overdueScope.label,
    overdueHref: `/tasks?tab=${overdueScope.tab}&overdue=1`,
  };
}

/** Deep-links to the best Tasks tab for viewing all active tasks of an event (avoids landing in Needs review / My tasks with 0 matches). */
export function eventTasksHref(actor: TaskActor, eventId: number): string {
  if (canSeeTaskTab(actor, "all")) return `/tasks?tab=all&event=${eventId}`;
  if (isCoordinatorFor(actor, eventId)) return `/tasks?tab=events&event=${eventId}`;
  return `/tasks?event=${eventId}`;
}

export function defaultTaskTab(
  allVisible: readonly TaskRow[],
  actor: TaskActor,
  profiles: ReadonlyMap<string, TaskProfile>,
): TaskTab {
  if (hasOversightTabs(actor) && allVisible.some((t) => t.status === "in_review" && canManageTask(actor, t, profiles))) {
    return "review";
  }
  const me = actor.username.toLowerCase();
  if (
    allVisible.some(
      (t) =>
        isActiveStatus(t.status) &&
        t.status !== "in_review" &&
        (t.assignee?.toLowerCase() === me || t.buddy?.toLowerCase() === me),
    )
  ) {
    return "mine";
  }
  return "pool";
}

function rawParamList(v: string | string[] | undefined): string[] {
  const arr = Array.isArray(v) ? v : v !== undefined ? [v] : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of arr) {
    const clean = item.trim();
    if (!clean || clean === "all" || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function parseTaskFilters(
  params: Record<string, string | string[] | undefined>,
  actor: TaskActor,
  fallbackTab: TaskTab = "mine",
): TaskFilters {
  const rawTabVal = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const normalizedTab = rawTabVal === "buddy" ? "mine" : (rawTabVal ?? fallbackTab);
  let tab: TaskTab = (TASK_TABS as readonly string[]).includes(normalizedTab)
    ? (normalizedTab as TaskTab)
    : fallbackTab;
  if (!canSeeTaskTab(actor, tab)) {
    tab = canSeeTaskTab(actor, fallbackTab) ? fallbackTab : "mine";
  }

  const depts: DeptFilterValue[] = [];
  if (tab !== "dept") {
    for (const d of rawParamList(params.dept)) {
      if (d === "club" || isDepartment(d)) depts.push(d);
    }
  }

  const statuses: TaskStatus[] = [];
  for (const s of rawParamList(params.status)) {
    if (isTaskStatus(s)) statuses.push(s);
  }

  const events: EventFilterValue[] = [];
  for (const e of rawParamList(params.event)) {
    if (e === "none") {
      events.push("none");
    } else {
      const n = Number(e);
      if (Number.isInteger(n) && n > 0 && !events.includes(n)) events.push(n);
    }
  }

  const persons: string[] = [];
  for (const p of rawParamList(params.person)) {
    const clean = p.replace(/^@/, "").toLowerCase().slice(0, 40);
    if (clean && !persons.includes(clean)) persons.push(clean);
  }

  const priorities: TaskPriority[] = [];
  for (const pr of rawParamList(params.priority)) {
    if (isTaskPriority(pr)) priorities.push(pr);
  }

  const rawOverdue = Array.isArray(params.overdue) ? params.overdue[0] : params.overdue;
  const overdue = rawOverdue === "1" || rawOverdue === "on" || rawOverdue === "true";

  const rawQ = Array.isArray(params.q) ? params.q[0] : params.q;
  const q = (rawQ ?? "").trim().slice(0, 80);

  return { tab, depts, statuses, events, persons, priorities, overdue, q };
}

export function tasksForTab(
  allVisible: readonly TaskRow[],
  actor: TaskActor,
  filters: TaskFilters,
  profiles: ReadonlyMap<string, TaskProfile>,
  today = todayIst(),
): TaskRow[] {
  const me = actor.username.toLowerCase();
  let rows: TaskRow[];

  switch (filters.tab) {
    case "mine":
      // Merged My tasks + Buddy view for active tasks
      rows = allVisible.filter(
        (t) =>
          isActiveStatus(t.status) &&
          (t.assignee?.toLowerCase() === me || t.buddy?.toLowerCase() === me),
      );
      break;
    case "pool":
      // Pool includes Claimable tasks, Dept Triage tasks for members/target leads, and unassigned tasks the viewer manages.
      rows = allVisible.filter(
        (t) =>
          t.status === "open" &&
          t.assignee === null &&
          (canClaimTask(actor, t) || canShowInterest(actor, t) || canOpenToClaim(actor, t) || canManageTask(actor, t, profiles)),
      );
      break;
    case "review":
      rows = allVisible.filter((t) => t.status === "in_review" && canManageTask(actor, t, profiles));
      break;
    case "dept":
      rows =
        actor.taskRole === "lead" && actor.department !== null
          ? allVisible.filter(
              (t) =>
                isActiveStatus(t.status) &&
                (t.department === actor.department ||
                  (t.assignee !== null && profiles.get(t.assignee.toLowerCase())?.department === actor.department)),
            )
          : [];
      break;
    case "events":
      rows = allVisible.filter((t) => isActiveStatus(t.status) && isCoordinatorFor(actor, t.event_id));
      break;
    case "all":
      rows =
        actor.taskRole === "board" || actor.taskRole === "lead"
          ? allVisible.filter((t) => isActiveStatus(t.status))
          : [];
      break;
    case "history":
      rows = allVisible.filter((t) => isHistoryStatus(t.status));
      break;
  }

  rows = rows.filter((t) => {
    if (filters.depts.length > 0) {
      const matchDept =
        (t.department === null && filters.depts.includes("club")) ||
        (t.department !== null && filters.depts.includes(t.department));
      if (!matchDept) return false;
    }
    if (filters.statuses.length > 0 && !filters.statuses.includes(t.status)) return false;
    if (filters.events.length > 0) {
      const matchEvent =
        (t.event_id === null && filters.events.includes("none")) ||
        (t.event_id !== null && filters.events.includes(t.event_id));
      if (!matchEvent) return false;
    }
    if (filters.priorities.length > 0 && !filters.priorities.includes(t.priority)) return false;
    if (filters.overdue && !isOverdue(t, today)) return false;
    if (filters.persons.length > 0) {
      const matchPerson = filters.persons.some((p) => {
        const inCurrent = t.assignee?.toLowerCase() === p || t.buddy?.toLowerCase() === p;
        const inHistory = filters.tab === "history" && t.ever_assignees.some((u) => u.toLowerCase() === p);
        return inCurrent || inHistory;
      });
      if (!matchPerson) return false;
    }
    if (filters.q) {
      const needle = filters.q.toLowerCase();
      const hay = [
        t.title,
        t.description,
        t.department ?? "club-wide",
        t.assignee ?? "",
        t.buddy ?? "",
        t.created_by,
        profiles.get(t.assignee?.toLowerCase() ?? "")?.display_name ?? "",
        profiles.get(t.buddy?.toLowerCase() ?? "")?.display_name ?? "",
      ];
      if (!hay.some((s) => s.toLowerCase().includes(needle))) return false;
    }
    return true;
  });

  return filters.tab === "history" ? sortHistory(rows) : sortTasks(rows, today);
}

// ---------------------------------------------------------------- Form Parsing (Zod)

const optUrlSchema = z
  .string()
  .trim()
  .max(500, "Link must be 500 characters or fewer.")
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || safeHttpUrl(v) !== null, "Link must start with https:// or http://.");

const optDateSchema = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Enter a valid date.");

const optUsernameSchema = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v.replace(/^@/, "").toLowerCase()));

const optDeptSchema = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || isDepartment(v), "Pick a valid department.");

const optEventIdSchema = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : Number(v)))
  .refine((v) => v === null || (Number.isInteger(v) && v > 0), "Pick a valid event.");

export const taskFormSchema = z.object({
  title: z.string().trim().min(3, "Title must be at least 3 characters.").max(160, "Title must be 160 characters or fewer."),
  description: z.string().trim().max(4000, "Description must be 4000 characters or fewer."),
  department: optDeptSchema,
  assignee: optUsernameSchema,
  buddy: optUsernameSchema,
  event_id: optEventIdSchema,
  priority: z.enum(TASK_PRIORITIES),
  due_date: optDateSchema,
  is_claimable: z.boolean().nullable().optional(),
});

export type ParsedTaskForm = {
  title: string;
  description: string;
  department: Department | null;
  assignee: string | null;
  buddy: string | null;
  event_id: number | null;
  priority: TaskPriority;
  due_date: string | null;
  is_claimable: boolean | null;
};

export function parseTaskForm(form: FormData): { ok: true; data: ParsedTaskForm } | { ok: false; errors: Record<string, string> } {
  const claimRaw = form.get("is_claimable");
  const is_claimable = claimRaw === "on" || claimRaw === "true" ? true : claimRaw === "false" ? false : null;
  const res = taskFormSchema.safeParse({
    title: String(form.get("title") ?? ""),
    description: String(form.get("description") ?? ""),
    department: String(form.get("department") ?? ""),
    assignee: String(form.get("assignee") ?? ""),
    buddy: String(form.get("buddy") ?? ""),
    event_id: String(form.get("event_id") ?? ""),
    priority: String(form.get("priority") ?? "normal"),
    due_date: String(form.get("due_date") ?? ""),
    is_claimable,
  });
  if (res.success) return { ok: true, data: { ...res.data, is_claimable } as ParsedTaskForm };
  const errors: Record<string, string> = {};
  for (const issue of res.error.issues) {
    const key = String(issue.path[0] ?? "form");
    if (!errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

export const submitReviewSchema = z.object({
  note: z.string().trim().min(3, "Add a short summary of what you completed.").max(1000, "Keep the note under 1000 characters."),
  link: optUrlSchema,
});

export function parseSubmitReview(form: FormData): { ok: true; note: string; link: string | null } | { ok: false; message: string } {
  const res = submitReviewSchema.safeParse({
    note: String(form.get("note") ?? ""),
    link: String(form.get("link") ?? ""),
  });
  if (!res.success) return { ok: false, message: res.error.issues[0]?.message ?? "Invalid review submission." };
  return { ok: true, note: res.data.note, link: res.data.link ? safeHttpUrl(res.data.link) : null };
}

export const reasonNoteSchema = z.object({
  note: z.string().trim().min(3, "Add a short reason (at least 3 characters).").max(500, "Keep the note under 500 characters."),
});

export function parseReasonNote(form: FormData, opts: { required: boolean }): { ok: true; note: string } | { ok: false; message: string } {
  const raw = String(form.get("note") ?? "").trim();
  if (!opts.required && raw === "") return { ok: true, note: "" };
  const res = reasonNoteSchema.safeParse({ note: raw });
  if (!res.success) return { ok: false, message: res.error.issues[0]?.message ?? "Invalid note." };
  return { ok: true, note: res.data.note };
}

export const shortNoteSchema = z.object({
  body: z.string().trim().min(1, "Write a short note first.").max(500, "Keep notes short (500 characters max)."),
  link: optUrlSchema,
});

export function parseShortNote(form: FormData): { ok: true; body: string; link: string | null } | { ok: false; message: string } {
  const res = shortNoteSchema.safeParse({
    body: String(form.get("body") ?? ""),
    link: String(form.get("link") ?? ""),
  });
  if (!res.success) return { ok: false, message: res.error.issues[0]?.message ?? "Invalid note." };
  return { ok: true, body: res.data.body, link: res.data.link ? safeHttpUrl(res.data.link) : null };
}

const optDivisionSchema = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || isClubDivision(v), "Pick a valid department.");

export const personProfileFormSchema = z.object({
  github_username: z.string().trim().transform((v) => v.replace(/^@/, "").toLowerCase()).pipe(z.string().min(1, "Username required.")),
  display_name: z.string().trim().min(2, "Enter their name (at least 2 characters).").max(80, "Name must be 80 characters or fewer."),
  department: optDivisionSchema,
});

export function parsePersonProfileForm(form: FormData):
  | { ok: true; data: { github_username: string; display_name: string; department: ClubDivision | null } }
  | { ok: false; message: string } {
  const res = personProfileFormSchema.safeParse({
    github_username: String(form.get("github_username") ?? ""),
    display_name: String(form.get("display_name") ?? ""),
    department: String(form.get("department") ?? ""),
  });
  if (!res.success) return { ok: false, message: res.error.issues[0]?.message ?? "Invalid person details." };
  return { ok: true, data: res.data as { github_username: string; display_name: string; department: ClubDivision | null } };
}

export function isCmsRoleValue(v: string): v is Role {
  return (ROLES as readonly string[]).includes(v);
}
