import "server-only";
import { createClient } from "@/lib/supabase/server";
import { ROLES, type Role } from "@/lib/roles";
import {
  actorDepartmentFor,
  isClubDivision,
  isTaskPriority,
  isTaskStatus,
  TASK_UPDATE_KINDS,
  taskRoleFor,
  type ClubDivision,
  type Department,
  type EventCoordinator,
  type TaskActor,
  type TaskEventSummary,
  type TaskInterestRow,
  type TaskProfile,
  type TaskRow,
  type TaskUpdateKind,
  type TaskUpdateRow,
} from "@/lib/tasks";

function normalizeProfile(r: Record<string, unknown>): TaskProfile {
  const rawRole = String(r.cms_role ?? "member");
  const cmsRole: Role = (ROLES as readonly string[]).includes(rawRole) ? (rawRole as Role) : "member";
  const rawDept = typeof r.department === "string" && isClubDivision(r.department) ? (r.department as ClubDivision) : null;
  return {
    github_username: String(r.github_username),
    display_name: String(r.display_name ?? ""),
    cms_role: cmsRole,
    department: rawDept,
    task_role: taskRoleFor(cmsRole, rawDept),
    updated_by: (r.updated_by as string | null) ?? null,
    updated_at: r.updated_at ? new Date(String(r.updated_at)).toISOString() : undefined,
  };
}

function normalizeCoordinator(r: Record<string, unknown>): EventCoordinator {
  return {
    id: Number(r.id),
    event_id: Number(r.event_id),
    github_username: String(r.github_username),
    assigned_by: String(r.assigned_by),
    assigned_at: new Date(String(r.assigned_at)).toISOString(),
  };
}

function normalizeTask(r: Record<string, unknown>): TaskRow {
  const rawStatus = String(r.status ?? "open");
  const rawPriority = String(r.priority ?? "normal");
  return {
    id: Number(r.id),
    title: String(r.title ?? ""),
    description: String(r.description ?? ""),
    department: (r.department as Department | null) ?? null,
    assignee: (r.assignee as string | null) ?? null,
    suggested_assignee: (r.suggested_assignee as string | null) ?? null,
    buddy: (r.buddy as string | null) ?? null,
    ever_assignees: Array.isArray(r.ever_assignees) ? r.ever_assignees.map(String) : [],
    is_claimable: Boolean(r.is_claimable),
    event_id: r.event_id != null ? Number(r.event_id) : null,
    status: isTaskStatus(rawStatus) ? rawStatus : "open",
    priority: isTaskPriority(rawPriority) ? rawPriority : "normal",
    due_date: r.due_date ? String(r.due_date).slice(0, 10) : null,
    review_note: (r.review_note as string | null) ?? null,
    review_url: (r.review_url as string | null) ?? null,
    created_by: String(r.created_by ?? ""),
    claimed_at: r.claimed_at ? new Date(String(r.claimed_at)).toISOString() : null,
    review_submitted_at: r.review_submitted_at ? new Date(String(r.review_submitted_at)).toISOString() : null,
    completed_at: r.completed_at ? new Date(String(r.completed_at)).toISOString() : null,
    completed_by: (r.completed_by as string | null) ?? null,
    created_at: r.created_at ? new Date(String(r.created_at)).toISOString() : new Date().toISOString(),
    updated_at: r.updated_at ? new Date(String(r.updated_at)).toISOString() : new Date().toISOString(),
  };
}

function normalizeInterest(r: Record<string, unknown>): TaskInterestRow {
  return {
    id: Number(r.id),
    task_id: Number(r.task_id),
    github_username: String(r.github_username).toLowerCase(),
    kind: r.kind === "buddy" ? "buddy" : "assignee",
    created_at: r.created_at ? new Date(String(r.created_at)).toISOString() : new Date().toISOString(),
  };
}

function normalizeUpdate(r: Record<string, unknown>): TaskUpdateRow {
  const rawKind = String(r.kind ?? "note");
  const kind: TaskUpdateKind = (TASK_UPDATE_KINDS as readonly string[]).includes(rawKind) ? (rawKind as TaskUpdateKind) : "note";
  return {
    id: Number(r.id),
    task_id: Number(r.task_id),
    author: String(r.author ?? "").toLowerCase(),
    kind,
    body: String(r.body ?? ""),
    link: (r.link as string | null) ?? null,
    created_at: r.created_at ? new Date(String(r.created_at)).toISOString() : new Date().toISOString(),
  };
}

export async function listTaskProfiles(): Promise<TaskProfile[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("task_profiles").select("*");
  return ((data ?? []) as Record<string, unknown>[])
    .map(normalizeProfile)
    .sort((a, b) => {
      const nameA = a.display_name.trim() || a.github_username;
      const nameB = b.display_name.trim() || b.github_username;
      return nameA.localeCompare(nameB, undefined, { sensitivity: "base" }) || a.github_username.localeCompare(b.github_username);
    });
}

export async function listEventCoordinators(eventId?: number): Promise<EventCoordinator[]> {
  const supabase = await createClient();
  let q = supabase.from("event_coordinators").select("*").order("id");
  if (eventId !== undefined) q = q.eq("event_id", eventId);
  const { data } = await q;
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeCoordinator);
}

export async function getTaskActor(
  username: string,
  cmsRole: Role,
  profiles?: readonly TaskProfile[],
  coordinators?: readonly EventCoordinator[],
): Promise<TaskActor> {
  const clean = username.toLowerCase();
  let prof = profiles?.find((p) => p.github_username.toLowerCase() === clean) ?? null;
  if (!prof) {
    const supabase = await createClient();
    const { data } = await supabase.from("task_profiles").select("*").eq("github_username", clean).maybeSingle();
    if (data) prof = normalizeProfile(data as Record<string, unknown>);
  }
  const coords = coordinators ?? (await listEventCoordinators());
  const coordinatedEventIds = coords
    .filter((c) => c.github_username.toLowerCase() === clean)
    .map((c) => c.event_id);

  const effectiveCmsRole = prof?.cms_role ?? cmsRole;
  const rawDept = prof?.department ?? null;
  return {
    username: clean,
    taskRole: taskRoleFor(effectiveCmsRole, rawDept),
    department: actorDepartmentFor(rawDept),
    coordinatedEventIds,
  };
}

export async function listVisibleTasks(): Promise<TaskRow[]> {
  const supabase = await createClient();
  const PAGE_SIZE = 1000;
  const all: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("tasks")
      .select("*")
      .order("id", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error || !data || data.length === 0) break;
    all.push(...(data as Record<string, unknown>[]));
    if (data.length < PAGE_SIZE) break;
  }
  return all.map(normalizeTask);
}

export async function getReopenConflictInfo(
  taskId: number,
): Promise<{ conflict: boolean; visibleId: number | null }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_reopen_conflict_task_id", { p_task_id: taskId });
  if (error || !data || typeof data !== "object") {
    return { conflict: false, visibleId: null };
  }
  const payload = data as { conflict?: unknown; visible_id?: unknown };
  const conflict = Boolean(payload.conflict);
  const visibleId = typeof payload.visible_id === "number" && Number.isInteger(payload.visible_id)
    ? payload.visible_id
    : payload.visible_id != null && Number.isInteger(Number(payload.visible_id))
      ? Number(payload.visible_id)
      : null;
  return { conflict, visibleId };
}

export async function getVisibleTaskById(taskId: number): Promise<TaskRow | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("tasks").select("*").eq("id", taskId).maybeSingle();
  return data ? normalizeTask(data as Record<string, unknown>) : null;
}

export async function listTaskInterests(taskId?: number): Promise<TaskInterestRow[]> {
  const supabase = await createClient();
  let q = supabase.from("task_interests").select("*").order("created_at", { ascending: true });
  if (taskId !== undefined) q = q.eq("task_id", taskId);
  const { data } = await q;
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeInterest);
}

export async function listTaskUpdates(taskId: number): Promise<TaskUpdateRow[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("task_updates").select("*").eq("task_id", taskId).order("id", { ascending: false });
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeUpdate);
}

function normalizeTaskEvent(e: Record<string, unknown>): TaskEventSummary {
  const rawOverride = e.status_override;
  const status_override =
    rawOverride === "active" || rawOverride === "upcoming" || rawOverride === "past" ? rawOverride : null;
  const rawMode = e.date_mode;
  const date_mode =
    rawMode === "exact" || rawMode === "month" || rawMode === "text" || rawMode === "tba" ? rawMode : "tba";
  return {
    id: Number(e.id),
    slug: String(e.slug ?? ""),
    title: String(e.title ?? ""),
    draft: Boolean(e.draft),
    status_override,
    date_mode,
    start_date: e.start_date ? String(e.start_date).slice(0, 10) : null,
    end_date: e.end_date ? String(e.end_date).slice(0, 10) : null,
    date_month: e.date_month ? String(e.date_month) : null,
    date_text: e.date_text ? String(e.date_text) : null,
  };
}

export async function listTaskEvents(): Promise<TaskEventSummary[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_task_events");
  if (!error && Array.isArray(data)) {
    return (data as Record<string, unknown>[]).map(normalizeTaskEvent);
  }
  const { data: rows } = await supabase
    .from("events")
    .select("id, slug, title, draft, status_override, date_mode, start_date, end_date, date_month, date_text")
    .eq("archived", false)
    .order("start_date", { ascending: true, nullsFirst: false });
  return ((rows ?? []) as Record<string, unknown>[]).map(normalizeTaskEvent);
}

export async function getEventTaskCount(eventId: number): Promise<number> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("event_task_count", { p_event_id: eventId });
  if (error) {
    // Fallback if migration 0023 isn't applied yet
    const { count } = await supabase.from("tasks").select("id", { count: "exact", head: true }).eq("event_id", eventId);
    return count ?? 0;
  }
  return Number(data ?? 0);
}
