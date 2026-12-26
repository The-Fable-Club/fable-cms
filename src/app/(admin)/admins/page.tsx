import { AddAdminForm } from "@/components/add-admin-form";
import { PeopleList, type PersonListRow } from "@/components/people-list";
import { requireCan } from "@/lib/auth";
import { rolesAddableBy } from "@/lib/admins";
import { can, ROLES, ROLE_INFO, type Role } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { listTaskProfiles } from "@/lib/tasks-db";
import { taskRoleFor } from "@/lib/tasks";

export const metadata = { title: "People" };

type Row = { github_username: string; role: Role; added_by: string | null; added_at: string };

export default async function Admins() {
  // admins see the list and can add people up to admin (plus set departments); removing, re-leveling, and assigning Board stay with owners
  const me = await requireCan("add_people");
  const owner = can(me.role, "manage_people");
  const supabase = await createClient();
  const [{ data }, profiles] = await Promise.all([
    supabase.from("admins").select("*").order("added_at"),
    listTaskProfiles(),
  ]);

  const profByUser = new Map(profiles.map((p) => [p.github_username.toLowerCase(), p]));
  const rows: PersonListRow[] = ((data ?? []) as Row[])
    .map((r) => {
      const p = profByUser.get(r.github_username.toLowerCase());
      const department = p?.department ?? null;
      return {
        github_username: r.github_username,
        role: r.role,
        display_name: p?.display_name ?? "",
        department,
        task_role: taskRoleFor(r.role, department),
        added_by: r.added_by,
      };
    })
    .sort((a, b) => {
      const nameA = a.display_name.trim() || a.github_username;
      const nameB = b.display_name.trim() || b.github_username;
      return nameA.localeCompare(nameB, undefined, { sensitivity: "base" }) || a.github_username.localeCompare(b.github_username);
    });

  const reversedRoles = [...ROLES].reverse();

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold">People</h1>
      <p className="text-sm text-ink/60">
        Only people listed here can sign in to the CMS. Being in the GitHub organisation or on the repository does not give access. Admins can add people up to Admin and assign club departments; only Owners can add Owners, change access levels, assign Board, or remove anyone.
      </p>
      <ul className="grid gap-px border-2 border-ink bg-ink text-sm sm:grid-cols-2">
        {reversedRoles.map((r) => (
          <li key={r} className="bg-paper p-3">
            <strong>{ROLE_INFO[r].label}</strong>
            <span className="block text-ink/70">{ROLE_INFO[r].summary}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-ink/60">
        Each CMS level includes everything below it. Inside Tasks, Admins/Owners explicitly assigned to Board act as Board, Admins/Owners assigned to a department act as Dept Leads, and everyone else acts as Members of their department.
      </p>
      <AddAdminForm roles={[...rolesAddableBy(me.role)].reverse()} isOwner={owner} />
      <PeopleList rows={rows} meUsername={me.username} meIsOwner={owner} />
    </div>
  );
}
