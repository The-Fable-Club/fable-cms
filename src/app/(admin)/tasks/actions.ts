"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCan } from "@/lib/auth";
import {
  parseReasonNote,
  parseShortNote,
  parseSubmitReview,
  parseTaskForm,
  type ReviewDecision,
} from "@/lib/tasks";
import {
  rpcAddTaskNote,
  rpcClaimTask,
  rpcCreateTask,
  rpcReleaseTask,
  rpcReviewTask,
  rpcSubmitReview,
  rpcUpdateTask,
} from "@/lib/tasks-db";
import type { FormState } from "@/app/(admin)/form-state";

export type InlineTaskState = { ok: boolean; message: string | null };

export async function createTaskAction(_prev: FormState, form: FormData): Promise<FormState> {
  await requireCan("read_tasks");
  const parsed = parseTaskForm(form);
  if (!parsed.ok) return { errors: parsed.errors, message: "Please fix the highlighted fields." };

  const res = await rpcCreateTask(parsed.data);
  if (!res.ok || !res.data) return { errors: {}, message: res.message };

  revalidatePath("/tasks");
  revalidatePath("/");
  redirect(`/tasks/${res.data.id}?created=1`);
}

export async function updateTaskAction(taskId: number, _prev: FormState, form: FormData): Promise<FormState> {
  await requireCan("read_tasks");
  const parsed = parseTaskForm(form);
  if (!parsed.ok) return { errors: parsed.errors, message: "Please fix the highlighted fields." };

  const res = await rpcUpdateTask(taskId, parsed.data);
  if (!res.ok) return { errors: {}, message: res.message };

  revalidatePath("/tasks");
  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/");
  redirect(`/tasks/${taskId}?msg=${encodeURIComponent("Task updated.")}`);
}

export async function claimTaskAction(form: FormData) {
  await requireCan("read_tasks");
  const taskId = Number(form.get("task_id"));
  const returnTo = String(form.get("return_to") ?? "/tasks?tab=pool");
  if (!Number.isInteger(taskId) || taskId <= 0) return;

  const res = await rpcClaimTask(taskId);
  revalidatePath("/tasks");
  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/");

  const safeBack = returnTo.startsWith("/tasks") ? returnTo : "/tasks?tab=pool";
  if (res.ok) {
    redirect(`/tasks/${taskId}?msg=${encodeURIComponent("Claimed. It is now in your active tasks.")}`);
  }
  const sep = safeBack.includes("?") ? "&" : "?";
  redirect(`${safeBack}${sep}msg=${encodeURIComponent(res.message)}`);
}

export async function releaseTaskAction(
  taskId: number,
  _prev: InlineTaskState,
  form: FormData,
): Promise<InlineTaskState> {
  await requireCan("read_tasks");
  const parsed = parseReasonNote(form, { required: true });
  if (!parsed.ok) return { ok: false, message: parsed.message };

  const res = await rpcReleaseTask(taskId, parsed.note);
  if (!res.ok) return { ok: false, message: res.message };
  revalidatePath("/tasks");
  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/");
  redirect(`/tasks/${taskId}?msg=${encodeURIComponent("Task released back to Open Pool.")}`);
}

export async function submitReviewAction(
  taskId: number,
  _prev: InlineTaskState,
  form: FormData,
): Promise<InlineTaskState> {
  await requireCan("read_tasks");
  const parsed = parseSubmitReview(form);
  if (!parsed.ok) return { ok: false, message: parsed.message };

  const res = await rpcSubmitReview(taskId, parsed.note, parsed.link);
  if (!res.ok) return { ok: false, message: res.message };
  revalidatePath("/tasks");
  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/");
  redirect(`/tasks/${taskId}?msg=${encodeURIComponent("Submitted for review.")}`);
}

export async function reviewTaskAction(
  taskId: number,
  decision: ReviewDecision,
  _prev: InlineTaskState,
  form: FormData,
): Promise<InlineTaskState> {
  await requireCan("read_tasks");
  const parsed = parseReasonNote(form, { required: decision === "request_changes" });
  if (!parsed.ok) return { ok: false, message: parsed.message };

  const res = await rpcReviewTask(taskId, decision, parsed.note);
  if (!res.ok) return { ok: false, message: res.message };
  revalidatePath("/tasks");
  revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/");
  redirect(`/tasks/${taskId}?msg=${encodeURIComponent(res.message)}`);
}

export async function addTaskNoteAction(
  taskId: number,
  _prev: InlineTaskState,
  form: FormData,
): Promise<InlineTaskState> {
  await requireCan("read_tasks");
  const parsed = parseShortNote(form);
  if (!parsed.ok) return { ok: false, message: parsed.message };

  const res = await rpcAddTaskNote(taskId, parsed.body, parsed.link);
  if (!res.ok) return { ok: false, message: res.message };
  revalidatePath(`/tasks/${taskId}`);
  return { ok: true, message: "Added." };
}
