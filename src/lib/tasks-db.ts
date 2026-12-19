import "server-only";
import { isLocalTasksDev } from "@/lib/local-dev";
import { withLocalPersona } from "@/lib/local-tasks-pg";
import { createClient } from "@/lib/supabase/server";
import type { EventRow } from "@/lib/snapshot";
import type {
  Department,
  EventCoordinator,
  ReviewDecision,
  TaskActor,
  TaskEventSummary,
  TaskPriority,
  TaskProfile,
  TaskRole,
  TaskRow,
  TaskUpdateRow,
} from "@/lib/tasks";

export type RpcResult<T = unknown> =
  | { ok: true; message: string; data?: T }
  | { ok: false; message: string };

type RawRpcPayload<R = Record<string, unknown>> = { ok?: boolean; message?: string; task?: R; update?: R };

function mapRpc<T, R = Record<string, unknown>>(
  raw: RawRpcPayload<R> | null | undefined,
  pick: (r: RawRpcPayload<R>) => T | undefined,
): RpcResult<T> {
  if (!raw || typeof raw !== "object") return { ok: false, message: "Unexpected database response." };
  if (!raw.ok) return { ok: false, message: raw.message || "Action failed." };
  return { ok: true, message: raw.message || "Done.", data: pick(raw) };
}

function normalizeTaskRow(r: Record<string, unknown>): TaskRow {
  return {
    id: Number(r.id),
    title: String(r.title),
    description: String(r.description ?? ""),
    department: (r.department as Department | null) ?? null,
    assignee: (r.assignee as string | null) ?? null,
    buddy: (r.buddy as string | null) ?? null,
    ever_assignees: Array.isArray(r.ever_assignees) ? (r.ever_assignees as string[]) : [],
    event_id: r.event_id === null || r.event_id === undefined ? null : Number(r.event_id),
    status: String(r.status) as TaskRow["status"],
    priority: String(r.priority) as TaskPriority,
    due_date: r.due_date ? String(r.due_date).slice(0, 10) : null,
    review_note: (r.review_note as string | null) ?? null,
    review_url: (r.review_url as string | null) ?? null,
    created_by: String(r.created_by),
    claimed_at: r.claimed_at ? new Date(String(r.claimed_at)).toISOString() : null,
    review_submitted_at: r.review_submitted_at ? new Date(String(r.review_submitted_at)).toISOString() : null,
    completed_at: r.completed_at ? new Date(String(r.completed_at)).toISOString() : null,
    completed_by: (r.completed_by as string | null) ?? null,
    created_at: new Date(String(r.created_at)).toISOString(),
    updated_at: new Date(String(r.updated_at)).toISOString(),
  };
}

function normalizeUpdateRow(r: Record<string, unknown>): TaskUpdateRow {
  return {
    id: Number(r.id),
    task_id: Number(r.task_id),
    author: String(r.author),
    kind: String(r.kind) as TaskUpdateRow["kind"],
    body: String(r.body ?? ""),
    link: (r.link as string | null) ?? null,
    created_at: new Date(String(r.created_at)).toISOString(),
  };
}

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
  if (isLocalTasksDev()) {
    return withLocalPersona(async (c) => {
      const r = await c.query(`select * from public.task_profiles order by case task_role when 'board' then 1 when 'lead' then 2 else 3 end, department nulls last, github_username`);
      return r.rows.map((x) => normalizeProfile(x as Record<string, unknown>));
    });
  }
  const supabase = await createClient();
  const { data } = await supabase.from("task_profiles").select("*").order("github_username");
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeProfile).sort((a, b) => {
    const rank = { board: 1, lead: 2, member: 3 };
    return rank[a.task_role] - rank[b.task_role] || (a.department ?? "").localeCompare(b.department ?? "") || a.github_username.localeCompare(b.github_username);
  });
}

export async function listEventCoordinators(eventId?: number): Promise<EventCoordinator[]> {
  if (isLocalTasksDev()) {
    return withLocalPersona(async (c) => {
      const r =
        eventId !== undefined
          ? await c.query(`select * from public.event_coordinators where event_id = $1 order by id`, [eventId])
          : await c.query(`select * from public.event_coordinators order by event_id, id`);
      return r.rows.map((x) => normalizeCoordinator(x as Record<string, unknown>));
    });
  }
  const supabase = await createClient();
  let q = supabase.from("event_coordinators").select("*").order("id");
  if (eventId !== undefined) q = q.eq("event_id", eventId);
  const { data } = await q;
  return ((data ?? []) as Record<string, unknown>[]).map(normalizeCoordinator);
}

export async function getTaskActor(username: string): Promise<TaskActor> {
  const me = username.toLowerCase();
  const [profiles, coords] = await Promise.all([listTaskProfiles(), listEventCoordinators()]);
  const mine = profiles.find((p) => p.github_username === me);
  const coordinatedEventIds = coords
    .filter((c) => c.github_username === me)
    .map((c) => c.event_id);
  return {
    username: me,
    taskRole: mine?.task_role ?? "member",
    department: mine?.department ?? null,
    coordinatedEventIds,
  };
}

export async function listTaskEvents(): Promise<TaskEventSummary[]> {
  if (isLocalTasksDev()) {
    return withLocalPersona(async (c) => {
      // In local dev mode, allow members to resolve event titles for tasks linked to events.
      const r = await c.query(`select id, slug, title from public.events order by start_date asc nulls last, title asc`);
      return r.rows.map((x) => ({ id: Number(x.id), slug: String(x.slug), title: String(x.title) }));
    });
  }
  const supabase = await createClient();
  const { data } = await supabase.from("events").select("id, slug, title").order("start_date", { ascending: true, nullsFirst: false });
  return ((data ?? []) as { id: number; slug: string; title: string }[]).map((e) => ({
    id: Number(e.id),
    slug: String(e.slug),
    title: String(e.title),
  }));
}

export async function listEventsFullLocal(): Promise<EventRow[]> {
  return withLocalPersona(async (c) => {
    const r = await c.query(`select * from public.events order by start_date asc nulls last, id asc`);
    return r.rows as EventRow[];
  });
}

export async function getEventFullLocal(id: number): Promise<EventRow | null> {
  return withLocalPersona(async (c) => {
    const r = await c.query(`select * from public.events where id = $1 limit 1`, [id]);
    return (r.rows[0] as EventRow | undefined) ?? null;
  });
}

export async function listAuditLocal(filter: { entity?: string; id?: string; actor?: string }) {
  return withLocalPersona(async (c) => {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter.entity) {
      params.push(filter.entity);
      clauses.push(`entity = $${params.length}`);
    }
    if (filter.id) {
      params.push(filter.id);
      clauses.push(`entity_id = $${params.length}`);
    }
    if (filter.actor) {
      params.push(filter.actor);
      clauses.push(`actor = $${params.length}`);
    }
    const where = clauses.length ? `where ${clauses.join(" and ")}` : "";
    const rows = (await c.query(`select id, at, actor, entity, entity_id, action, detail from public.audit_log ${where} order by id desc limit 300`, params)).rows;
    const seen = (await c.query(`select distinct actor, entity from public.audit_log limit 5000`)).rows;
    return { rows, seen };
  });
}

export async function listVisibleTasks(): Promise<{ rows: TaskRow[]; error: string | null }> {
  try {
    if (isLocalTasksDev()) {
      const rows = await withLocalPersona(async (c) => {
        const r = await c.query(`select * from public.tasks order by id desc`);
        return r.rows.map((x) => normalizeTaskRow(x as Record<string, unknown>));
      });
      return { rows, error: null };
    }
    const supabase = await createClient();
    const { data, error } = await supabase.from("tasks").select("*").order("id", { ascending: false }).limit(1000);
    if (error) return { rows: [], error: error.message };
    return { rows: ((data ?? []) as Record<string, unknown>[]).map(normalizeTaskRow), error: null };
  } catch (e) {
    return { rows: [], error: e instanceof Error ? e.message : "Could not load tasks." };
  }
}

export async function getVisibleTaskById(id: number): Promise<{ task: TaskRow | null; updates: TaskUpdateRow[]; error: string | null }> {
  try {
    if (isLocalTasksDev()) {
      return withLocalPersona(async (c) => {
        const tr = await c.query(`select * from public.tasks where id = $1`, [id]);
        if (!tr.rows[0]) return { task: null, updates: [], error: null };
        const ur = await c.query(`select * from public.task_updates where task_id = $1 order by id asc`, [id]);
        return {
          task: normalizeTaskRow(tr.rows[0] as Record<string, unknown>),
          updates: ur.rows.map((x) => normalizeUpdateRow(x as Record<string, unknown>)),
          error: null,
        };
      });
    }
    const supabase = await createClient();
    const [{ data: t, error: tErr }, { data: u, error: uErr }] = await Promise.all([
      supabase.from("tasks").select("*").eq("id", id).maybeSingle(),
      supabase.from("task_updates").select("*").eq("task_id", id).order("id", { ascending: true }),
    ]);
    if (tErr) return { task: null, updates: [], error: tErr.message };
    if (!t) return { task: null, updates: [], error: null };
    return {
      task: normalizeTaskRow(t as Record<string, unknown>),
      updates: uErr ? [] : ((u ?? []) as Record<string, unknown>[]).map(normalizeUpdateRow),
      error: null,
    };
  } catch (e) {
    return { task: null, updates: [], error: e instanceof Error ? e.message : "Could not load task." };
  }
}

export async function getEventTaskCount(eventId: number): Promise<number> {
  if (isLocalTasksDev()) {
    return withLocalPersona(async (c) => {
      const r = await c.query(`select public.event_task_count($1) as n`, [eventId]);
      return Number(r.rows[0]?.n ?? 0);
    });
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("event_task_count", { p_event_id: eventId });
  if (error) {
    // Fallback if migration 0023 isn't applied yet on an environment
    const { count } = await supabase.from("tasks").select("id", { count: "exact", head: true }).eq("event_id", eventId);
    return count ?? 0;
  }
  return Number(data ?? 0);
}

// ---------------------------------------------------------------- Mutations (RPCs)

export async function rpcCreateTask(input: {
  title: string;
  description: string;
  department: Department | null;
  assignee: string | null;
  buddy: string | null;
  event_id: number | null;
  priority: TaskPriority;
  due_date: string | null;
}): Promise<RpcResult<TaskRow>> {
  try {
    if (isLocalTasksDev()) {
      return withLocalPersona(async (c) => {
        const r = await c.query(`select public.create_task($1,$2,$3,$4,$5,$6,$7,$8) as res`, [
          input.title,
          input.description,
          input.department,
          input.assignee,
          input.buddy,
          input.event_id,
          input.priority,
          input.due_date,
        ]);
        return mapRpc(r.rows[0]?.res as RawRpcPayload<Record<string, unknown>>, (x) => (x.task ? normalizeTaskRow(x.task) : undefined));
      });
    }
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("create_task", {
      p_title: input.title,
      p_description: input.description,
      p_department: input.department,
      p_assignee: input.assignee,
      p_buddy: input.buddy,
      p_event_id: input.event_id,
      p_priority: input.priority,
      p_due_date: input.due_date,
    });
    if (error) return { ok: false, message: error.message };
    return mapRpc(data as RawRpcPayload<Record<string, unknown>>, (x) => (x.task ? normalizeTaskRow(x.task) : undefined));
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not create task." };
  }
}

export async function rpcUpdateTask(
  taskId: number,
  input: {
    title: string;
    description: string;
    department: Department | null;
    assignee: string | null;
    buddy: string | null;
    event_id: number | null;
    priority: TaskPriority;
    due_date: string | null;
  },
): Promise<RpcResult<TaskRow>> {
  try {
    if (isLocalTasksDev()) {
      return withLocalPersona(async (c) => {
        const r = await c.query(`select public.update_task_details($1,$2,$3,$4,$5,$6,$7,$8,$9) as res`, [
          taskId,
          input.title,
          input.description,
          input.department,
          input.assignee,
          input.buddy,
          input.event_id,
          input.priority,
          input.due_date,
        ]);
        return mapRpc(r.rows[0]?.res as RawRpcPayload<Record<string, unknown>>, (x) => (x.task ? normalizeTaskRow(x.task) : undefined));
      });
    }
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("update_task_details", {
      p_task_id: taskId,
      p_title: input.title,
      p_description: input.description,
      p_department: input.department,
      p_assignee: input.assignee,
      p_buddy: input.buddy,
      p_event_id: input.event_id,
      p_priority: input.priority,
      p_due_date: input.due_date,
    });
    if (error) return { ok: false, message: error.message };
    return mapRpc(data as RawRpcPayload<Record<string, unknown>>, (x) => (x.task ? normalizeTaskRow(x.task) : undefined));
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not update task." };
  }
}

export async function rpcClaimTask(taskId: number): Promise<RpcResult<TaskRow>> {
  try {
    if (isLocalTasksDev()) {
      return withLocalPersona(async (c) => {
        const r = await c.query(`select public.claim_task($1) as res`, [taskId]);
        return mapRpc(r.rows[0]?.res as RawRpcPayload<Record<string, unknown>>, (x) => (x.task ? normalizeTaskRow(x.task) : undefined));
      });
    }
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("claim_task", { p_task_id: taskId });
    if (error) return { ok: false, message: error.message };
    return mapRpc(data as RawRpcPayload<Record<string, unknown>>, (x) => (x.task ? normalizeTaskRow(x.task) : undefined));
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not claim task." };
  }
}

export async function rpcReleaseTask(taskId: number, note: string): Promise<RpcResult<TaskRow>> {
  try {
    if (isLocalTasksDev()) {
      return withLocalPersona(async (c) => {
        const r = await c.query(`select public.release_task($1, $2) as res`, [taskId, note]);
        return mapRpc(r.rows[0]?.res as RawRpcPayload<Record<string, unknown>>, (x) => (x.task ? normalizeTaskRow(x.task) : undefined));
      });
    }
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("release_task", { p_task_id: taskId, p_note: note });
    if (error) return { ok: false, message: error.message };
    return mapRpc(data as RawRpcPayload<Record<string, unknown>>, (x) => (x.task ? normalizeTaskRow(x.task) : undefined));
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not release task." };
  }
}

export async function rpcSubmitReview(taskId: number, note: string, url: string | null): Promise<RpcResult<TaskRow>> {
  try {
    if (isLocalTasksDev()) {
      return withLocalPersona(async (c) => {
        const r = await c.query(`select public.submit_task_for_review($1, $2, $3) as res`, [taskId, note, url]);
        return mapRpc(r.rows[0]?.res as RawRpcPayload<Record<string, unknown>>, (x) => (x.task ? normalizeTaskRow(x.task) : undefined));
      });
    }
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("submit_task_for_review", {
      p_task_id: taskId,
      p_note: note,
      p_url: url,
    });
    if (error) return { ok: false, message: error.message };
    return mapRpc(data as RawRpcPayload<Record<string, unknown>>, (x) => (x.task ? normalizeTaskRow(x.task) : undefined));
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not submit for review." };
  }
}

export async function rpcReviewTask(taskId: number, decision: ReviewDecision, note: string): Promise<RpcResult<TaskRow>> {
  try {
    if (isLocalTasksDev()) {
      return withLocalPersona(async (c) => {
        const r = await c.query(`select public.review_task($1, $2, $3) as res`, [taskId, decision, note]);
        return mapRpc(r.rows[0]?.res as RawRpcPayload<Record<string, unknown>>, (x) => (x.task ? normalizeTaskRow(x.task) : undefined));
      });
    }
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("review_task", {
      p_task_id: taskId,
      p_decision: decision,
      p_note: note,
    });
    if (error) return { ok: false, message: error.message };
    return mapRpc(data as RawRpcPayload<Record<string, unknown>>, (x) => (x.task ? normalizeTaskRow(x.task) : undefined));
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not complete review action." };
  }
}

export async function rpcAddTaskNote(taskId: number, body: string, link: string | null): Promise<RpcResult<TaskUpdateRow>> {
  try {
    if (isLocalTasksDev()) {
      return withLocalPersona(async (c) => {
        const r = await c.query(`select public.add_task_note($1, $2, $3) as res`, [taskId, body, link]);
        return mapRpc(r.rows[0]?.res as RawRpcPayload<Record<string, unknown>>, (x) => (x.update ? normalizeUpdateRow(x.update) : undefined));
      });
    }
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("add_task_note", {
      p_task_id: taskId,
      p_body: body,
      p_link: link,
    });
    if (error) return { ok: false, message: error.message };
    return mapRpc(data as RawRpcPayload<Record<string, unknown>>, (x) => (x.update ? normalizeUpdateRow(x.update) : undefined));
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not add note." };
  }
}

export async function saveTaskProfile(input: {
  github_username: string;
  display_name: string;
  task_role: TaskRole;
  department: Department | null;
}): Promise<RpcResult> {
  try {
    const dept = input.task_role === "board" ? null : input.department;
    if (isLocalTasksDev()) {
      return withLocalPersona(async (c) => {
        const r = await c.query(
          `insert into public.task_profiles (github_username, display_name, task_role, department)
           values ($1, $2, $3, $4)
           on conflict (github_username) do update
           set display_name = excluded.display_name,
               task_role = excluded.task_role,
               department = excluded.department
           returning github_username`,
          [input.github_username.toLowerCase(), input.display_name, input.task_role, dept],
        );
        if (!r.rows.length) return { ok: false, message: "Permission denied." };
        return { ok: true, message: `Saved @${input.github_username.toLowerCase()}.` };
      });
    }
    const supabase = await createClient();
    const { error } = await supabase
      .from("task_profiles")
      .upsert(
        {
          github_username: input.github_username.toLowerCase(),
          display_name: input.display_name,
          task_role: input.task_role,
          department: dept,
        },
        { onConflict: "github_username" },
      );
    if (error) return { ok: false, message: error.message };
    return { ok: true, message: `Saved @${input.github_username.toLowerCase()}.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not save roster entry." };
  }
}

export async function addEventCoordinator(eventId: number, username: string, actorUsername: string): Promise<RpcResult> {
  const clean = username.trim().replace(/^@/, "").toLowerCase();
  try {
    if (isLocalTasksDev()) {
      return withLocalPersona(async (c) => {
        const r = await c.query(
          `insert into public.event_coordinators (event_id, github_username, assigned_by)
           values ($1, $2, $3)
           returning id`,
          [eventId, clean, actorUsername.toLowerCase()],
        );
        if (!r.rows.length) return { ok: false, message: "Permission denied." };
        return { ok: true, message: `Assigned @${clean} as coordinator.` };
      });
    }
    const supabase = await createClient();
    const { error } = await supabase
      .from("event_coordinators")
      .insert({ event_id: eventId, github_username: clean, assigned_by: actorUsername.toLowerCase() });
    if (error) {
      if (error.code === "23505") return { ok: false, message: `@${clean} is already a coordinator for this event.` };
      return { ok: false, message: error.message };
    }
    return { ok: true, message: `Assigned @${clean} as coordinator.` };
  } catch (e) {
    const err = e as { code?: string; message?: string };
    if (err.code === "23505") return { ok: false, message: `@${clean} is already a coordinator for this event.` };
    return { ok: false, message: err.message || "Could not assign coordinator." };
  }
}

export async function removeEventCoordinator(eventId: number, username: string): Promise<RpcResult> {
  const clean = username.trim().replace(/^@/, "").toLowerCase();
  try {
    if (isLocalTasksDev()) {
      return withLocalPersona(async (c) => {
        const r = await c.query(
          `delete from public.event_coordinators where event_id = $1 and github_username = $2 returning id`,
          [eventId, clean],
        );
        if (!r.rows.length) return { ok: false, message: "Coordinator not found or permission denied." };
        return { ok: true, message: `Removed @${clean}.` };
      });
    }
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("event_coordinators")
      .delete()
      .eq("event_id", eventId)
      .eq("github_username", clean)
      .select("id");
    if (error) return { ok: false, message: error.message };
    if (!data?.length) return { ok: false, message: "Coordinator not found or permission denied." };
    return { ok: true, message: `Removed @${clean}.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not remove coordinator." };
  }
}
