"use server";

import { revalidatePath } from "next/cache";
import { requireCan } from "@/lib/auth";
import { parseTaskProfileForm } from "@/lib/tasks";
import { saveTaskProfile } from "@/lib/tasks-db";

export type RosterRowState = { ok: boolean; message: string | null };

export async function saveTaskProfileAction(_prev: RosterRowState, form: FormData): Promise<RosterRowState> {
  await requireCan("manage_task_team");
  const parsed = parseTaskProfileForm(form);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const res = await saveTaskProfile(parsed.data);
  if (!res.ok) return { ok: false, message: res.message };
  revalidatePath("/tasks/team");
  revalidatePath("/tasks");
  return { ok: true, message: res.message };
}
