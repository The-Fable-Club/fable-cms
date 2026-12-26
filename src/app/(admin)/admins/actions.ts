"use server";

import { revalidatePath } from "next/cache";
import { requireCan, requireOwner } from "@/lib/auth";
import { canChangeRole, canEditProfile, canRemove, parseNewAdmin, rolesAddableBy, type AdminRow } from "@/lib/admins";
import { can, ROLES, type Role } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { isClubDivision, type ClubDivision } from "@/lib/tasks";

export type AdminsState = { message: string | null; ok: boolean };

async function list() {
  const supabase = await createClient();
  const { data } = await supabase.from("admins").select("github_username, role");
  return { supabase, admins: (data ?? []) as AdminRow[] };
}

function revalidatePeople() {
  revalidatePath("/admins");
  revalidatePath("/events/new");
  revalidatePath("/events");
}

export async function addAdminAction(_prev: AdminsState, form: FormData): Promise<AdminsState> {
  // owners add at any level; admins up to admin (the database enforces the same, migration 0021)
  const me = await requireCan("add_people");
  const parsed = parseNewAdmin(
    String(form.get("username") ?? ""),
    String(form.get("role") ?? ""),
    String(form.get("display_name") ?? ""),
    String(form.get("department") ?? ""),
    me.role,
  );
  if (!parsed.ok) return { ok: false, message: parsed.message };
  if (!rolesAddableBy(me.role).includes(parsed.role)) return { ok: false, message: "Only an owner can add an owner." };

  const { supabase, admins } = await list();
  if (admins.some((a) => a.github_username === parsed.username)) return { ok: false, message: "They are already in the list." };

  const { error } = await supabase
    .from("admins")
    .insert({ github_username: parsed.username, role: parsed.role, added_by: me.username });
  if (error) return { ok: false, message: `Could not add them: ${error.message}` };

  const { error: profErr } = await supabase
    .from("task_profiles")
    .update({ display_name: parsed.display_name, department: parsed.department })
    .eq("github_username", parsed.username);

  revalidatePeople();
  if (profErr) {
    return {
      ok: false,
      message: `Added @${parsed.username} as ${parsed.role}, but could not save name/department: ${profErr.message}`,
    };
  }
  const deptLabel = parsed.department ? ` (${parsed.department})` : "";
  return { ok: true, message: `Added ${parsed.display_name} (@${parsed.username}) as ${parsed.role}${deptLabel}.` };
}

export async function savePeopleBatchAction(_prev: AdminsState, form: FormData): Promise<AdminsState> {
  const me = await requireCan("add_people");
  const canChangeAnyRole = can(me.role, "manage_people");
  const supabase = await createClient();

  const [{ data: adminRows }, { data: profileRows }] = await Promise.all([
    supabase.from("admins").select("github_username, role"),
    supabase.from("task_profiles").select("github_username, department"),
  ]);

  const currentAdmins = (adminRows ?? []) as AdminRow[];
  const deptByUser = new Map<string, ClubDivision | null>(
    ((profileRows ?? []) as { github_username: string; department: string | null }[]).map((p) => [
      p.github_username.toLowerCase(),
      typeof p.department === "string" && isClubDivision(p.department) ? p.department : null,
    ]),
  );

  // Track cumulative admin roles across batch rows so removing the last owner across multiple edits is still caught.
  const workingAdmins: AdminRow[] = currentAdmins.map((a) => ({ ...a }));
  const roleUpdates: { username: string; role: Role }[] = [];
  const deptUpdates: { username: string; department: ClubDivision | null }[] = [];

  for (const row of currentAdmins) {
    const u = row.github_username;
    const rawRole = form.get(`role:${u}`);
    const rawDept = form.get(`dept:${u}`);
    const curDept = deptByUser.get(u.toLowerCase()) ?? null;

    let effectiveRole: Role = row.role;
    if (rawRole !== null && u !== me.username) {
      const nextRoleStr = String(rawRole);
      const nextRole = ROLES.find((r) => r === nextRoleStr);
      if (!nextRole) return { ok: false, message: `Invalid role for @${u}.` };
      if (nextRole !== row.role) {
        if (!canChangeAnyRole) {
          return { ok: false, message: "Only CMS owners can change access levels." };
        }
        const check = canChangeRole(workingAdmins, me.username, u, nextRole);
        if (!check.ok) return { ok: false, message: check.message };
        const w = workingAdmins.find((a) => a.github_username === u);
        if (w) w.role = nextRole;
        effectiveRole = nextRole;
        roleUpdates.push({ username: u, role: nextRole });
      }
    }

    if (rawDept !== null) {
      const rawDeptStr = String(rawDept).trim();
      let nextDept: ClubDivision | null = null;
      if (rawDeptStr !== "") {
        if (!isClubDivision(rawDeptStr)) return { ok: false, message: `Invalid department for @${u}.` };
        nextDept = rawDeptStr;
      }
      // If CMS role was lowered below admin/owner, Board is automatically cleared cleanly.
      if (nextDept === "Board" && effectiveRole !== "admin" && effectiveRole !== "owner") {
        nextDept = null;
      }
      if (nextDept !== curDept) {
        const perm = canEditProfile(me.role, effectiveRole, curDept, nextDept);
        if (!perm.ok) return { ok: false, message: `@${u}: ${perm.message}` };
        deptUpdates.push({ username: u, department: nextDept });
      }
    }
  }

  if (roleUpdates.length === 0 && deptUpdates.length === 0) {
    return { ok: true, message: "No changes to save." };
  }

  for (const r of roleUpdates) {
    const { error } = await supabase.from("admins").update({ role: r.role }).eq("github_username", r.username);
    if (error) return { ok: false, message: `Could not update role for @${r.username}: ${error.message}` };
  }
  for (const d of deptUpdates) {
    const { error } = await supabase.from("task_profiles").update({ department: d.department }).eq("github_username", d.username);
    if (error) return { ok: false, message: `Could not update department for @${d.username}: ${error.message}` };
  }

  const changedUsers = new Set([...roleUpdates.map((r) => r.username), ...deptUpdates.map((d) => d.username)]);
  revalidatePeople();
  return {
    ok: true,
    message: `Saved changes for ${changedUsers.size} ${changedUsers.size === 1 ? "person" : "people"}.`,
  };
}

export async function removeAdminAction(form: FormData) {
  const owner = await requireOwner();
  const target = String(form.get("username") ?? "");
  const { supabase, admins } = await list();
  if (!canRemove(admins, owner.username, target).ok) return;
  await supabase.from("admins").delete().eq("github_username", target);
  revalidatePeople();
}
