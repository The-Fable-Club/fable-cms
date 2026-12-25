import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Department, EventCoordinator, TaskProfile, TaskRole } from "@/lib/tasks";

function normalizeProfile(r: Record<string, unknown>): TaskProfile {
  return {
    github_username: String(r.github_username),
    display_name: String(r.display_name ?? ""),
    task_role: String(r.task_role) as TaskRole,
    department: (r.department as Department | null) ?? null,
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

export async function listTaskProfiles(): Promise<TaskProfile[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("task_profiles").select("*").order("github_username");
  const rank: Record<TaskRole, number> = { board: 1, lead: 2, member: 3 };
  return ((data ?? []) as Record<string, unknown>[])
    .map(normalizeProfile)
    .sort(
      (a, b) =>
        rank[a.task_role] - rank[b.task_role] ||
        (a.department ?? "").localeCompare(b.department ?? "") ||
        a.github_username.localeCompare(b.github_username),
    );
}

export async function listEventCoordinators(eventId?: number): Promise<EventCoordinator[]> {
  const supabase = await createClient();
  let q = supabase.from("event_coordinators").select("*").order("id");
  if (eventId !== undefined) q = q.eq("event_id", eventId);
  const { data } = await q;
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeCoordinator);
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
