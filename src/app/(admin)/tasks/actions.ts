"use server";

import { revalidatePath } from "next/cache";
import { requireCan } from "@/lib/auth";
import { canCreateTask, parseTaskForm } from "@/lib/tasks";
import { getTaskActor, listTaskProfiles } from "@/lib/tasks-db";
import { createClient } from "@/lib/supabase/server";

export type CreateTaskState = {
  ok: boolean;
  message: string | null;
  errors: Record<string, string>;
  createdId?: number;
};

export type TaskActionState = {
  ok: boolean;
  message: string | null;
};

function revalidateTasks(taskId?: number) {
  revalidatePath("/tasks");
  if (taskId !== undefined) revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/");
}

export async function createTaskAction(_prev: CreateTaskState, form: FormData): Promise<CreateTaskState> {
  const admin = await requireCan("read_tasks");
  const parsed = parseTaskForm(form);
  if (!parsed.ok) {
    return { ok: false, errors: parsed.errors, message: "Not created: please fix the highlighted fields." };
  }

  const profiles = await listTaskProfiles();
  const profileMap = new Map(profiles.map((p) => [p.github_username.toLowerCase(), p]));
  const actor = await getTaskActor(admin.username, admin.role, profiles);

  const check = canCreateTask(
    actor,
    {
      eventId: parsed.data.event_id,
      department: parsed.data.department,
      assignee: parsed.data.assignee,
    },
    profileMap,
  );
  if (!check.ok) {
    return { ok: false, errors: {}, message: check.message };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_task", {
    p_title: parsed.data.title,
    p_description: parsed.data.description,
    p_department: parsed.data.department,
    p_assignee: parsed.data.assignee,
    p_buddy: parsed.data.buddy,
    p_event_id: parsed.data.event_id,
    p_priority: parsed.data.priority,
    p_due_date: parsed.data.due_date,
    p_is_claimable: parsed.data.is_claimable,
  });

  if (error) {
    return { ok: false, errors: {}, message: `Could not create task: ${error.message}` };
  }
  const payload = data as { ok?: boolean; message?: string; task?: { id?: number; suggested_assignee?: string | null } } | null;
  if (!payload?.ok) {
    return { ok: false, errors: {}, message: payload?.message || "Could not create task." };
  }

  revalidateTasks(payload.task?.id);
  const createdMsg = payload.task?.suggested_assignee
    ? `Created "${parsed.data.title}" in ${parsed.data.department} triage (suggested @${payload.task.suggested_assignee} for Dept Lead approval).`
    : `Created "${parsed.data.title}".`;
  return {
    ok: true,
    errors: {},
    message: createdMsg,
    createdId: payload.task?.id,
  };
}

export async function claimTaskAction(_prev: TaskActionState, form: FormData): Promise<TaskActionState> {
  await requireCan("read_tasks");
  const taskId = Number(form.get("task_id"));
  if (!Number.isInteger(taskId) || taskId <= 0) return { ok: false, message: "Invalid task." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("claim_task", { p_task_id: taskId });
  if (error) return { ok: false, message: error.message };
  const payload = data as { ok?: boolean; message?: string } | null;
  revalidateTasks(taskId);
  return { ok: Boolean(payload?.ok), message: payload?.message ?? null };
}

export async function toggleInterestAction(_prev: TaskActionState, form: FormData): Promise<TaskActionState> {
  await requireCan("read_tasks");
  const taskId = Number(form.get("task_id"));
  if (!Number.isInteger(taskId) || taskId <= 0) return { ok: false, message: "Invalid task." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("toggle_task_interest", { p_task_id: taskId });
  if (error) return { ok: false, message: error.message };
  const payload = data as { ok?: boolean; message?: string } | null;
  revalidateTasks(taskId);
  return { ok: Boolean(payload?.ok), message: payload?.message ?? null };
}

export async function openToClaimAction(_prev: TaskActionState, form: FormData): Promise<TaskActionState> {
  await requireCan("read_tasks");
  const taskId = Number(form.get("task_id"));
  if (!Number.isInteger(taskId) || taskId <= 0) return { ok: false, message: "Invalid task." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("open_task_for_claiming", { p_task_id: taskId });
  if (error) return { ok: false, message: error.message };
  const payload = data as { ok?: boolean; message?: string } | null;
  revalidateTasks(taskId);
  return { ok: Boolean(payload?.ok), message: payload?.message ?? null };
}

export async function quickAssignAction(_prev: TaskActionState, form: FormData): Promise<TaskActionState> {
  await requireCan("read_tasks");
  const taskId = Number(form.get("task_id"));
  const assignee = String(form.get("assignee") ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!Number.isInteger(taskId) || taskId <= 0) return { ok: false, message: "Invalid task." };
  if (!assignee) return { ok: false, message: "Pick a member to assign first." };

  const supabase = await createClient();
  const { data: taskRow, error: fetchErr } = await supabase.from("tasks").select("*").eq("id", taskId).maybeSingle();
  if (fetchErr || !taskRow) return { ok: false, message: "Task not found or not visible." };

  const { data, error } = await supabase.rpc("update_task_details", {
    p_task_id: taskId,
    p_title: String(taskRow.title),
    p_description: String(taskRow.description ?? ""),
    p_department: (taskRow.department as string | null) ?? null,
    p_assignee: assignee,
    p_buddy: (taskRow.buddy as string | null) ?? null,
    p_event_id: taskRow.event_id != null ? Number(taskRow.event_id) : null,
    p_priority: String(taskRow.priority ?? "normal"),
    p_due_date: taskRow.due_date ? String(taskRow.due_date).slice(0, 10) : null,
  });

  if (error) return { ok: false, message: error.message };
  const payload = data as { ok?: boolean; message?: string } | null;
  revalidateTasks(taskId);
  return { ok: Boolean(payload?.ok), message: payload?.message ?? null };
}
