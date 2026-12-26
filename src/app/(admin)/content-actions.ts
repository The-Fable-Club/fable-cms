"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCan } from "@/lib/auth";
import { can, canDeleteEvent, canSaveEvent } from "@/lib/roles";
import { parseEventForm, parseMemberForm } from "@/lib/forms";
import { publicEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { MAX_EVENT_COORDINATORS } from "@/lib/tasks";
import { getEventTaskCount } from "@/lib/tasks-db";
import type { FormState } from "./form-state";

type DbError = { code?: string; message: string } | null;
function friendly(error: NonNullable<DbError>): FormState {
  if (error.code === "23505") return { errors: { slug: "That web address is already used. Pick another." }, message: "Not saved: that web address is already used." };
  if (error.code === "23503") return { errors: {}, message: "Cannot delete this record because other records (such as tasks, registrations, or attendance) depend on it. Hide it instead." };
  if (error.code === "42501") return { errors: {}, message: "You don't have permission to do that." };
  if (error.code === "23514") return { errors: {}, message: `Not saved: a value was rejected by the database (${error.message}).` };
  return { errors: {}, message: `Not saved: ${error.message}` };
}

export async function saveEventAction(id: number | null, _prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireCan("edit_draft_events");
  const parsed = parseEventForm(form, publicEnv().url);
  if (!parsed.ok) return { errors: parsed.errors, message: "Not saved: please fix the highlighted fields." };

  const coordinators = [...new Set(form.getAll("coordinators").map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
  if (coordinators.length > MAX_EVENT_COORDINATORS) {
    return {
      errors: { coordinators: `An event can have at most ${MAX_EVENT_COORDINATORS} coordinators.` },
      message: "Not saved: please fix the highlighted fields.",
    };
  }
  if (!can(admin.role, "manage_event_coordinators") && coordinators.includes(admin.username.toLowerCase())) {
    return {
      errors: { coordinators: "Only CMS Admins and Owners can add themselves as an event coordinator." },
      message: "Not saved: please fix the highlighted fields.",
    };
  }

  const supabase = await createClient();
  let existingDraft: boolean | null = null;
  if (id !== null) {
    const { data } = await supabase.from("events").select("draft").eq("id", id).maybeSingle();
    if (!data) return { errors: {}, message: "Not saved: that event no longer exists, or you can't see it." };
    existingDraft = Boolean(data.draft);
  }
  const allowed = canSaveEvent(admin.role, { existingDraft, newDraft: Boolean(parsed.row.draft) });
  if (!allowed.ok) return { errors: {}, message: allowed.message };

  if (id === null) {
    // Atomic RPC allows creator (drafts) and admin/owner to set initial 0-2 coordinators on creation only.
    const { data: rpcRes, error: rpcErr } = await supabase.rpc("create_event_with_coordinators", {
      p_row: parsed.row,
      p_coordinators: coordinators,
    });
    if (rpcErr) return friendly(rpcErr);
    const payload = rpcRes as { ok?: boolean; code?: string; message?: string } | null;
    if (!payload?.ok) {
      return friendly({ code: payload?.code, message: payload?.message || "Could not create event." });
    }
  } else {
    const { error } = await supabase.from("events").update(parsed.row).eq("id", id);
    if (error) return friendly(error);

    // Only CMS admins/owners may modify coordinators on an already-existing event.
    if (can(admin.role, "manage_event_coordinators")) {
      const { data: curRows, error: curErr } = await supabase
        .from("event_coordinators")
        .select("github_username")
        .eq("event_id", id);
      if (curErr) return friendly(curErr);

      const current = new Set((curRows ?? []).map((r) => String(r.github_username).toLowerCase()));
      const desired = new Set(coordinators);
      const toRemove = [...current].filter((u) => !desired.has(u));
      const toAdd = [...desired].filter((u) => !current.has(u));

      if (toRemove.length > 0) {
        const { error: delErr } = await supabase
          .from("event_coordinators")
          .delete()
          .eq("event_id", id)
          .in("github_username", toRemove);
        if (delErr) return friendly(delErr);
      }
      if (toAdd.length > 0) {
        const { error: insErr } = await supabase
          .from("event_coordinators")
          .insert(toAdd.map((u) => ({ event_id: id, github_username: u, assigned_by: admin.username })));
        if (insErr) return friendly(insErr);
      }
    }
  }

  revalidatePath("/events");
  if (id !== null) revalidatePath(`/events/${id}`);
  revalidatePath("/");
  redirect("/events?saved=1");
}

export async function deleteEventAction(id: number, _prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireCan("edit_draft_events");
  const supabase = await createClient();
  const { data } = await supabase.from("events").select("id, slug, draft").eq("id", id).maybeSingle();
  if (!data) return { errors: {}, message: "Not deleted: that event no longer exists, or you can't see it." };
  const [regs, roster, checks, taskCount] = await Promise.all([
    supabase.from("registrations").select("id", { count: "exact", head: true }).eq("event_slug", data.slug),
    supabase.from("attendance_roster").select("event_id", { count: "exact", head: true }).eq("event_id", id),
    supabase.from("attendance_checkpoints").select("event_id", { count: "exact", head: true }).eq("event_id", id),
    getEventTaskCount(id),
  ]);
  const check = canDeleteEvent(
    admin.role,
    {
      draft: Boolean(data.draft),
      slug: data.slug,
      registrations: regs.count ?? 0,
      attendance: (roster.count ?? 0) + (checks.count ?? 0),
      tasks: taskCount,
    },
    String(form.get("confirm") ?? ""),
  );
  if (!check.ok) return { errors: {}, message: check.message };

  const { data: gone, error } = await supabase.from("events").delete().eq("id", id).select("id");
  if (error) return friendly(error);
  if (!gone?.length) return { errors: {}, message: "Not deleted: the database refused (you may not have permission)." };
  revalidatePath("/events");
  revalidatePath("/");
  redirect("/events?deleted=1");
}

export async function saveMemberAction(id: number | null, _prev: FormState, form: FormData): Promise<FormState> {
  await requireCan("manage_members");
  const parsed = parseMemberForm(form, publicEnv().url);
  if (!parsed.ok) return { errors: parsed.errors, message: "Not saved: please fix the highlighted fields." };

  const supabase = await createClient();
  const { error } = id === null ? await supabase.from("members").insert(parsed.row) : await supabase.from("members").update(parsed.row).eq("id", id);
  if (error) return friendly(error);
  revalidatePath("/members");
  revalidatePath("/");
  redirect("/members?saved=1");
}
