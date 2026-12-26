"use server";

import { revalidatePath } from "next/cache";
import { requireCan } from "@/lib/auth";
import {
  canChangeBuddy,
  canManageTask,
  parseReasonNote,
  parseShortNote,
  parseSubmitReview,
  parseTaskForm,
  REVIEW_DECISIONS,
  type ReviewDecision,
} from "@/lib/tasks";
import { getTaskActor, getVisibleTaskById, listTaskProfiles } from "@/lib/tasks-db";
import { createClient } from "@/lib/supabase/server";

export type DetailActionState = {
  ok: boolean;
  message: string | null;
  errors?: Record<string, string>;
};

function revalidateAll(taskId: number) {
  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/tasks");
  revalidatePath("/");
}

export async function submitReviewAction(
  taskId: number,
  _prev: DetailActionState,
  form: FormData,
): Promise<DetailActionState> {
  await requireCan("read_tasks");
  const parsed = parseSubmitReview(form);
  if (!parsed.ok) return { ok: false, message: parsed.message };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("submit_task_for_review", {
    p_task_id: taskId,
    p_note: parsed.note,
    p_url: parsed.link,
  });
  if (error) return { ok: false, message: error.message };
  const payload = data as { ok?: boolean; message?: string } | null;
  revalidateAll(taskId);
  return { ok: Boolean(payload?.ok), message: payload?.message ?? null };
}

export async function releaseTaskAction(
  taskId: number,
  _prev: DetailActionState,
  form: FormData,
): Promise<DetailActionState> {
  await requireCan("read_tasks");
  const parsed = parseReasonNote(form, { required: true });
  if (!parsed.ok) return { ok: false, message: parsed.message };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("release_task", {
    p_task_id: taskId,
    p_note: parsed.note,
  });
  if (error) return { ok: false, message: error.message };
  const payload = data as { ok?: boolean; message?: string } | null;
  revalidateAll(taskId);
  return { ok: Boolean(payload?.ok), message: payload?.message ?? null };
}

export async function reviewTaskAction(
  taskId: number,
  _prev: DetailActionState,
  form: FormData,
): Promise<DetailActionState> {
  await requireCan("read_tasks");
  const rawDecision = String(form.get("decision") ?? "");
  const decision = REVIEW_DECISIONS.find((d) => d === rawDecision) as ReviewDecision | undefined;
  if (!decision) return { ok: false, message: "Choose a valid review action." };

  const parsed = parseReasonNote(form, { required: decision === "request_changes" });
  if (!parsed.ok) return { ok: false, message: parsed.message };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("review_task", {
    p_task_id: taskId,
    p_decision: decision,
    p_note: parsed.note,
  });
  if (error) return { ok: false, message: error.message };
  const payload = data as { ok?: boolean; message?: string } | null;
  revalidateAll(taskId);
  return { ok: Boolean(payload?.ok), message: payload?.message ?? null };
}

export async function updateTaskDetailsAction(
  taskId: number,
  _prev: DetailActionState,
  form: FormData,
): Promise<DetailActionState> {
  const admin = await requireCan("read_tasks");
  const parsed = parseTaskForm(form);
  if (!parsed.ok) return { ok: false, errors: parsed.errors, message: "Fix the highlighted fields." };

  const [task, profiles] = await Promise.all([getVisibleTaskById(taskId), listTaskProfiles()]);
  if (!task) return { ok: false, message: "Task not found." };
  const profileMap = new Map(profiles.map((p) => [p.github_username.toLowerCase(), p]));
  const actor = await getTaskActor(admin.username, admin.role, profiles);

  if (!canManageTask(actor, task, profileMap)) {
    return { ok: false, message: "You don't have permission to edit this task." };
  }
  const buddyToSave = canChangeBuddy(actor, task) ? parsed.data.buddy : task.buddy;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("update_task_details", {
    p_task_id: taskId,
    p_title: parsed.data.title,
    p_description: parsed.data.description,
    p_department: parsed.data.department,
    p_assignee: parsed.data.assignee,
    p_buddy: buddyToSave,
    p_event_id: parsed.data.event_id,
    p_priority: parsed.data.priority,
    p_due_date: parsed.data.due_date,
  });
  if (error) return { ok: false, message: error.message };
  const payload = data as { ok?: boolean; message?: string } | null;
  revalidateAll(taskId);
  return { ok: Boolean(payload?.ok), errors: {}, message: payload?.message ?? null };
}

export async function addTaskNoteAction(
  taskId: number,
  _prev: DetailActionState,
  form: FormData,
): Promise<DetailActionState> {
  await requireCan("read_tasks");
  const parsed = parseShortNote(form);
  if (!parsed.ok) return { ok: false, message: parsed.message };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_task_note", {
    p_task_id: taskId,
    p_body: parsed.body,
    p_link: parsed.link,
  });
  if (error) return { ok: false, message: error.message };
  const payload = data as { ok?: boolean; message?: string } | null;
  revalidateAll(taskId);
  return { ok: Boolean(payload?.ok), message: payload?.message ?? null };
}

export async function toggleBuddyInterestAction(
  taskId: number,
): Promise<DetailActionState> {
  await requireCan("read_tasks");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("toggle_buddy_interest", {
    p_task_id: taskId,
  });
  if (error) return { ok: false, message: error.message };
  const payload = data as { ok?: boolean; message?: string } | null;
  revalidateAll(taskId);
  return { ok: Boolean(payload?.ok), message: payload?.message ?? null };
}

export async function assignBuddyAction(
  taskId: number,
  _prev: DetailActionState,
  form: FormData,
): Promise<DetailActionState> {
  await requireCan("read_tasks");
  const buddy = String(form.get("buddy") ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!buddy) return { ok: false, message: "Pick a member to assign as buddy." };

  const supabase = await createClient();
  const { data: taskRow, error: fetchErr } = await supabase.from("tasks").select("*").eq("id", taskId).maybeSingle();
  if (fetchErr || !taskRow) return { ok: false, message: "Task not found or not visible." };

  const { data, error } = await supabase.rpc("update_task_details", {
    p_task_id: taskId,
    p_title: String(taskRow.title),
    p_description: String(taskRow.description ?? ""),
    p_department: (taskRow.department as string | null) ?? null,
    p_assignee: (taskRow.assignee as string | null) ?? null,
    p_buddy: buddy,
    p_event_id: taskRow.event_id != null ? Number(taskRow.event_id) : null,
    p_priority: String(taskRow.priority ?? "normal"),
    p_due_date: taskRow.due_date ? String(taskRow.due_date).slice(0, 10) : null,
  });
  if (error) return { ok: false, message: error.message };
  const payload = data as { ok?: boolean; message?: string } | null;
  revalidateAll(taskId);
  return { ok: Boolean(payload?.ok), message: payload?.message ?? null };
}
