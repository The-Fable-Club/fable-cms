// Task Manager domain rules, permissions, state transitions, validation and filters.
// Pure module (no database/server imports) so it is unit-tested in tests/tasks.test.ts.
// The database (migration 0023_tasks.sql) enforces these exact same rules via RLS,
// triggers and atomic RPCs; this module mirrors them for UI display and early validation.

import { z } from "zod";
import { DEPARTMENTS, safeHttpUrl } from "@/lib/applications";

export { DEPARTMENTS, safeHttpUrl };
export type Department = (typeof DEPARTMENTS)[number];

/** Club operational hierarchy — strictly separate from CMS `admins.role`! */
export const TASK_ROLES = ["member", "lead", "board"] as const;
export type TaskRole = (typeof TASK_ROLES)[number];

export const TASK_ROLE_LABEL: Record<TaskRole, string> = {
  member: "Member",
  lead: "Dept Lead",
  board: "Board",
};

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

export const TASK_TABS = ["mine", "pool", "review", "buddy", "all", "history"] as const;
export type TaskTab = (typeof TASK_TABS)[number];

export const MAX_EVENT_COORDINATORS = 2;

export type TaskProfile = {
  github_username: string;
  display_name: string;
  task_role: TaskRole;
  department: Department | null;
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

export type TaskInterestRow = {
  id: number;
  task_id: number;
  github_username: string;
  created_at: string;
};

export type TaskEventSummary = {
  id: number;
  slug: string;
  title: string;
};

export type TaskRow = {
  id: number;
  title: string;
  description: string;
  department: Department | null;
  assignee: string | null;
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

export function hasOversightTabs(actor: TaskActor): boolean {
  return actor.taskRole === "board" || actor.taskRole === "lead" || actor.coordinatedEventIds.length > 0;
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
  if (actor.taskRole === "board") return { ok: true };
  if (isCoordinatorFor(actor, input.eventId)) return { ok: true };

  if (actor.taskRole === "lead") {
    if (!input.assignee) return { ok: true };
    const target = input.assignee.toLowerCase();
    if (target === actor.username.toLowerCase()) return { ok: true };
    const targetProfile = profiles.get(target);
    if (!actor.department || !targetProfile || targetProfile.department !== actor.department) {
      return { ok: false, message: "Dept leads can only assign tasks directly to themselves or members of their own department. Leave it open for the target dept lead to triage." };
    }
    return { ok: true };
  }

  return { ok: false, message: "Only Board, Dept Leads, and Event Coordinators (for their event) can create tasks." };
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

/** Whether `actor` can reopen a `cancelled` task back to `open`. */
export function canReopenTask(
  actor: TaskActor,
  task: TaskRow,
  profiles: ReadonlyMap<string, TaskProfile>,
): boolean {
  if (task.status !== "cancelled") return false;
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

export function canAssignOnTask(
  actor: TaskActor,
  task: TaskRow,
  nextAssignee: string | null,
  profiles: ReadonlyMap<string, TaskProfile>,
): { ok: true } | { ok: false; message: string } {
  if (!canManageTask(actor, task, profiles)) {
    return { ok: false, message: "You don't have permission to manage this task." };
  }
  if (!nextAssignee) return { ok: true };
  if (actor.taskRole === "board" || isCoordinatorFor(actor, task.event_id)) return { ok: true };
  const target = nextAssignee.toLowerCase();
  if (target === actor.username.toLowerCase()) return { ok: true };
  const targetDept = profiles.get(target)?.department;
  if (actor.department && targetDept === actor.department) return { ok: true };
  return { ok: false, message: "Dept leads can only assign tasks directly to themselves or members of their own department." };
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

/** Eligible to view & click "Show interest" while an open dept task awaits Lead triage (`is_claimable = false`). */
export function canShowInterest(actor: TaskActor, task: TaskRow): boolean {
  if (task.status !== "open" || task.assignee !== null || task.is_claimable) return false;
  if (actor.taskRole === "board" || actor.taskRole === "lead") return true;
  if (isCoordinatorFor(actor, task.event_id)) return true;
  if (task.department === null) return true;
  return actor.department !== null && task.department === actor.department;
}

/** Eligible to open a dept-triaged open task so anyone in that dept can claim it. */
export function canOpenToClaim(actor: TaskActor, task: TaskRow): boolean {
  if (task.status !== "open" || task.assignee !== null || task.is_claimable) return false;
  if (actor.taskRole === "board") return true;
  if (isCoordinatorFor(actor, task.event_id)) return true;
  return actor.taskRole === "lead" && actor.department !== null && task.department === actor.department;
}

/** Whether `actor` can claim this open task (first-come, first-serve — requires `is_claimable = true`). */
export function canClaimTask(actor: TaskActor, task: TaskRow): boolean {
  if (task.status !== "open" || task.assignee !== null || !task.is_claimable) return false;
  if (actor.taskRole === "board" || actor.taskRole === "lead") return true;
  if (isCoordinatorFor(actor, task.event_id)) return true;
  if (task.department === null) return true;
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
): ReviewDecision[] {
  if (task.status === "cancelled") {
    return canReopenTask(actor, task, profiles) ? ["reopen"] : [];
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
): TaskProfile[] {
  if (actor.taskRole === "board" || isCoordinatorFor(actor, eventId)) return [...profiles];
  if (actor.taskRole === "lead") {
    return profiles.filter(
      (p) =>
        p.github_username.toLowerCase() === actor.username.toLowerCase() ||
        (actor.department !== null && p.department === actor.department),
    );
  }
  return [];
}

export function todayIst(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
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

export type TaskFilters = {
  tab: TaskTab;
  dept: Department | "club" | "all";
  status: TaskStatus | "all";
  eventId: number | "none" | "all";
  person: string;
  priority: TaskPriority | "all";
  overdue: boolean;
  q: string;
};

export function parseTaskFilters(params: Record<string, string | undefined>, actor: TaskActor): TaskFilters {
  const rawTab = params.tab ?? "mine";
  let tab: TaskTab = (TASK_TABS as readonly string[]).includes(rawTab) ? (rawTab as TaskTab) : "mine";
  if ((tab === "all" || tab === "review") && !hasOversightTabs(actor)) tab = "mine";

  const rawDept = params.dept ?? "all";
  const dept: TaskFilters["dept"] =
    rawDept === "club" ? "club" : isDepartment(rawDept) ? rawDept : "all";

  const rawStatus = params.status ?? "all";
  const status: TaskFilters["status"] = isTaskStatus(rawStatus) ? rawStatus : "all";

  const rawEvent = params.event ?? "all";
  const parsedEvent = Number(rawEvent);
  const eventId: TaskFilters["eventId"] =
    rawEvent === "none" ? "none" : Number.isInteger(parsedEvent) && parsedEvent > 0 ? parsedEvent : "all";

  const person = (params.person ?? "").trim().replace(/^@/, "").toLowerCase().slice(0, 40);
  const rawPriority = params.priority ?? "all";
  const priority: TaskFilters["priority"] = isTaskPriority(rawPriority) ? rawPriority : "all";
  const overdue = params.overdue === "1";
  const q = (params.q ?? "").trim().slice(0, 80);

  return { tab, dept, status, eventId, person, priority, overdue, q };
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
      rows = allVisible.filter((t) => isActiveStatus(t.status) && t.assignee?.toLowerCase() === me);
      break;
    case "pool":
      // Pool includes both Claimable open tasks AND Dept Triage open tasks where the user can Show Interest / Open to Claim.
      rows = allVisible.filter(
        (t) =>
          t.status === "open" &&
          t.assignee === null &&
          (canClaimTask(actor, t) || canShowInterest(actor, t) || canOpenToClaim(actor, t)),
      );
      break;
    case "review":
      rows = allVisible.filter((t) => t.status === "in_review" && canManageTask(actor, t, profiles));
      break;
    case "buddy":
      rows = allVisible.filter((t) => isActiveStatus(t.status) && t.buddy?.toLowerCase() === me);
      break;
    case "all":
      rows = allVisible.filter(
        (t) =>
          isActiveStatus(t.status) &&
          (actor.taskRole === "board" || actor.taskRole === "lead" || isCoordinatorFor(actor, t.event_id)),
      );
      break;
    case "history":
      rows = allVisible.filter((t) => isHistoryStatus(t.status));
      break;
  }

  rows = rows.filter((t) => {
    if (filters.dept === "club" && t.department !== null) return false;
    if (filters.dept !== "all" && filters.dept !== "club" && t.department !== filters.dept) return false;
    if (filters.status !== "all" && t.status !== filters.status) return false;
    if (filters.eventId === "none" && t.event_id !== null) return false;
    if (typeof filters.eventId === "number" && t.event_id !== filters.eventId) return false;
    if (filters.priority !== "all" && t.priority !== filters.priority) return false;
    if (filters.overdue && !isOverdue(t, today)) return false;
    if (filters.person) {
      const p = filters.person;
      const inCurrent = t.assignee?.toLowerCase() === p || t.buddy?.toLowerCase() === p;
      const inHistory = filters.tab === "history" && t.ever_assignees.some((u) => u.toLowerCase() === p);
      if (!inCurrent && !inHistory) return false;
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

export const taskProfileFormSchema = z
  .object({
    github_username: z.string().trim().transform((v) => v.replace(/^@/, "").toLowerCase()).pipe(z.string().min(1, "Username required.")),
    display_name: z.string().trim().max(80, "Display name must be 80 characters or fewer."),
    task_role: z.enum(TASK_ROLES),
    department: optDeptSchema,
  })
  .refine((d) => d.task_role !== "lead" || d.department !== null, {
    message: "Dept Leads must have a department assigned.",
    path: ["department"],
  });

export function parseTaskProfileForm(form: FormData):
  | { ok: true; data: { github_username: string; display_name: string; task_role: TaskRole; department: Department | null } }
  | { ok: false; message: string } {
  const res = taskProfileFormSchema.safeParse({
    github_username: String(form.get("github_username") ?? ""),
    display_name: String(form.get("display_name") ?? ""),
    task_role: String(form.get("task_role") ?? "member"),
    department: String(form.get("department") ?? ""),
  });
  if (!res.success) return { ok: false, message: res.error.issues[0]?.message ?? "Invalid roster entry." };
  return { ok: true, data: res.data as { github_username: string; display_name: string; task_role: TaskRole; department: Department | null } };
}
