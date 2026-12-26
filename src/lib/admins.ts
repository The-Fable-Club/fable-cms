// Rules for managing who can use the CMS. The database enforces who may change the list
// (owners: anything; admins: add people up to admin, migration 0021); these checks keep an
// owner from locking everyone out by accident.
import { RANK, ROLES, type Role } from "@/lib/roles";
import { isClubDivision, type ClubDivision } from "@/lib/tasks";

/** The levels this person may give when adding someone: owners any, admins up to admin. */
export function rolesAddableBy(actor: Role): Role[] {
  if (actor === "owner") return [...ROLES];
  if (RANK[actor] >= RANK.admin) return ROLES.filter((r) => r !== "owner");
  return [];
}

export type AdminRow = { github_username: string; role: Role };

const GITHUB_USERNAME = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;

export function parseNewAdmin(
  usernameInput: string,
  roleInput: string,
  displayNameInput: string,
  departmentInput = "",
  actorRole: Role = "owner",
):
  | { ok: true; username: string; role: Role; display_name: string; department: ClubDivision | null }
  | { ok: false; message: string } {
  const display_name = displayNameInput.trim();
  if (display_name.length < 2 || display_name.length > 80) {
    return { ok: false, message: "Enter their actual name (2–80 characters)." };
  }
  const username = usernameInput.trim().replace(/^@/, "").toLowerCase();
  if (!GITHUB_USERNAME.test(username) || username.includes("--")) return { ok: false, message: "That is not a valid GitHub username." };
  const role = ROLES.find((r) => r === roleInput);
  if (!role) return { ok: false, message: "Choose a level." };
  const rawDept = departmentInput.trim();
  let department: ClubDivision | null = null;
  if (rawDept !== "") {
    if (!isClubDivision(rawDept)) return { ok: false, message: "Choose a valid department." };
    department = rawDept;
  }
  if (department === "Board") {
    if (role !== "admin" && role !== "owner") {
      return { ok: false, message: "Only CMS admins and owners can hold the Board department." };
    }
    if (actorRole !== "owner") {
      return { ok: false, message: "Only CMS owners can assign someone to Board." };
    }
  }
  return { ok: true, username, role, display_name, department };
}

/** Can `actorRole` update Name & Department on a person's profile? Mirrors `task_profiles_stamp` in 0023. */
export function canEditProfile(
  actorRole: Role,
  targetCmsRole: Role,
  targetCurrentDept: ClubDivision | null,
  nextDept: ClubDivision | null,
): { ok: true } | { ok: false; message: string } {
  if (RANK[actorRole] < RANK.admin) return { ok: false, message: "You don't have permission to edit people profiles." };
  if (nextDept === "Board" && targetCmsRole !== "admin" && targetCmsRole !== "owner") {
    return { ok: false, message: "Only CMS admins and owners can hold the Board department." };
  }
  if (actorRole !== "owner") {
    if (targetCmsRole === "owner" || targetCurrentDept === "Board" || nextDept === "Board") {
      return { ok: false, message: "Only CMS owners can assign Board or modify owner/Board profiles." };
    }
  }
  return { ok: true };
}

/** Can `actor` remove `target` from the list? Never yourself, never the last owner. */
export function canRemove(admins: AdminRow[], actor: string, target: string): { ok: true } | { ok: false; message: string } {
  const t = admins.find((a) => a.github_username === target);
  if (!t) return { ok: false, message: "That person is not in the list." };
  if (target === actor) return { ok: false, message: "You can't remove yourself. Ask another owner." };
  if (t.role === "owner" && admins.filter((a) => a.role === "owner").length <= 1) return { ok: false, message: "There must always be at least one owner." };
  return { ok: true };
}

/** Can `actor` change `target`'s role to `role`? Nobody changes their own level (so an owner can't demote or lock themselves out), and the last owner can't be demoted. */
export function canChangeRole(admins: AdminRow[], actor: string, target: string, role: Role): { ok: true } | { ok: false; message: string } {
  if (target === actor) return { ok: false, message: "You can't change your own access level. Ask another owner." };
  const t = admins.find((a) => a.github_username === target);
  if (!t) return { ok: false, message: "That person is not in the list." };
  if (t.role === "owner" && role !== "owner" && admins.filter((a) => a.role === "owner").length <= 1) return { ok: false, message: "There must always be at least one owner." };
  return { ok: true };
}
