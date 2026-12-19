"use server";

import { revalidatePath } from "next/cache";
import { requireCan } from "@/lib/auth";
import { addEventCoordinator, removeEventCoordinator } from "@/lib/tasks-db";

export type CoordinatorActionState = { ok: boolean; message: string | null };

export async function assignCoordinatorAction(
  eventId: number,
  _prev: CoordinatorActionState,
  form: FormData,
): Promise<CoordinatorActionState> {
  const admin = await requireCan("manage_event_coordinators");
  const username = String(form.get("github_username") ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!username) return { ok: false, message: "Pick a member from the dropdown first." };
  const res = await addEventCoordinator(eventId, username, admin.username);
  if (!res.ok) return { ok: false, message: res.message };
  revalidatePath(`/events/${eventId}`);
  revalidatePath("/tasks");
  return { ok: true, message: res.message };
}

export async function removeCoordinatorAction(eventId: number, form: FormData) {
  await requireCan("manage_event_coordinators");
  const username = String(form.get("github_username") ?? "").trim().toLowerCase();
  if (!username) return;
  await removeEventCoordinator(eventId, username);
  revalidatePath(`/events/${eventId}`);
  revalidatePath("/tasks");
}
