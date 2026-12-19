// Who can do what in the CMS. Four levels; each includes everything below it.
// The DATABASE enforces the same rules with row level security (migration 0006); this file drives
// what the app shows and refuses early, and is kept in step with the policies by tests.

export const ROLES = ["member", "creator", "admin", "owner"] as const;
export type Role = (typeof ROLES)[number];

export const RANK: Record<Role, number> = { member: 1, creator: 2, admin: 3, owner: 4 };

export const ROLE_INFO: Record<Role, { label: string; summary: string }> = {
  member: { label: "Member", summary: "Can read applications and registrations. Cannot change or publish anything." },
  creator: { label: "Creator", summary: "Can also create events and save them as drafts. Cannot edit members, change live events or publish." },
  admin: { label: "Admin", summary: "Can also manage everything on the site (events, members, sign-ups), take attendance and OD, and publish. Can add people up to Admin; cannot remove anyone or change levels." },
  owner: { label: "Owner", summary: "Everything, including adding, removing and re-leveling people, and rolling back releases." },
};

export function roleFromRank(rank: number | null | undefined): Role | null {
  return ROLES.find((r) => RANK[r] === rank) ?? null;
}

/** The lowest role allowed to do each thing. */
export const MIN_ROLE = {
  read_signups: "member", // applications and registrations: view and download
  read_questions: "member", // questions asked under events
  read_tasks: "member", // open the Tasks tab (fine-grained club roles live in task_profiles)
  answer_questions: "creator", // write or edit an answer (not shown until an admin says so)
  edit_draft_events: "creator", // create events, edit events that are still drafts
  upload_media: "creator",
  edit_live_events: "admin", // change or delete an event that is not a draft, and take a draft live
  manage_members: "admin", // the people shown on the site
  triage_signups: "admin", // change status and notes on applications and registrations
  take_attendance: "admin", // import the roster, add walk-ins, manage checkpoints, mark people present, set OD slots and overrides
  moderate_questions: "admin", // show an answer on the site, hide, email the asker, delete
  manage_task_team: "admin", // set club task roles (board/lead/member) and department inside /tasks/team
  manage_event_coordinators: "admin", // assign 1-2 event coordinators on an event
  publish: "admin",
  view_releases: "admin",
  view_activity: "admin", // the audit trail: who changed what, everywhere (the database allows admins and owners)
  clean_media: "admin", // delete uploaded files nothing uses any more
  rollback: "owner", // retry a rebuild, publish an old release again
  add_people: "admin", // add someone as member, creator or admin (the database refuses owner)
  manage_people: "owner", // remove people, change levels, add owners
} as const satisfies Record<string, Role>;

export type Action = keyof typeof MIN_ROLE;

export const can = (role: Role | null | undefined, action: Action) => !!role && RANK[role] >= RANK[MIN_ROLE[action]];

/** Can this role save changes to an event, given whether it is (or will be) a draft? */
export function canSaveEvent(role: Role, opts: { existingDraft: boolean | null; newDraft: boolean }): { ok: true } | { ok: false; message: string } {
  if (can(role, "edit_live_events")) return { ok: true };
  if (!can(role, "edit_draft_events")) return { ok: false, message: "You don't have permission to edit events." };
  if (opts.existingDraft === false) return { ok: false, message: "Only admins can change an event that is already live. Ask an admin." };
  if (!opts.newDraft) return { ok: false, message: "Only admins can take an event live. Keep it as a draft." };
  return { ok: true };
}

/** Can this role delete this event? Same split as saving: drafts are a creator's to remove, a
 * live event needs an admin (the database's events_delete policy says the same). Deleting asks
 * for the web address typed back, and is refused while people have registered or attendance has
 * been taken: those records hang off the event, so hide it instead. */
export function canDeleteEvent(
  role: Role,
  e: { draft: boolean; slug: string; registrations: number; attendance: number; tasks?: number },
  typed: string,
): { ok: true } | { ok: false; message: string } {
  if (!can(role, "edit_draft_events")) return { ok: false, message: "You don't have permission to delete events." };
  if (!e.draft && !can(role, "edit_live_events")) return { ok: false, message: "Only admins can delete an event that is live. Ask an admin." };
  if (typed.trim() !== e.slug) return { ok: false, message: `Not deleted: type the web address (${e.slug}) to confirm.` };
  const taskCount = e.tasks ?? 0;
  if (e.registrations > 0 || e.attendance > 0 || taskCount > 0) {
    const what = [
      e.registrations ? `${e.registrations} registration${e.registrations === 1 ? "" : "s"}` : "",
      e.attendance ? "attendance records" : "",
      taskCount ? `${taskCount} task${taskCount === 1 ? "" : "s"}` : "",
    ]
      .filter(Boolean)
      .join(" and ");
    return { ok: false, message: `Not deleted: this event has ${what}. Hide it instead (tick "Hide this event from the site" and save), so nothing is lost.` };
  }
  return { ok: true };
}

/** The pages in the navigation for a role. */
export const NAV: { href: string; label: string; action: Action }[] = [
  { href: "/", label: "Dashboard", action: "read_signups" },
  { href: "/tasks", label: "Tasks", action: "read_tasks" },
  { href: "/events", label: "Events", action: "edit_draft_events" },
  { href: "/members", label: "Members", action: "manage_members" },
  { href: "/applications", label: "Applications", action: "read_signups" },
  { href: "/registrations", label: "Registrations", action: "read_signups" },
  { href: "/questions", label: "Questions", action: "read_questions" },
  { href: "/attendance", label: "Attendance", action: "read_signups" }, // members can look; changes need take_attendance
  { href: "/releases", label: "Releases", action: "view_releases" },
  { href: "/activity", label: "Activity", action: "view_activity" },
  { href: "/media", label: "Media", action: "clean_media" },
  { href: "/admins", label: "People", action: "add_people" },
];
export const navFor = (role: Role) => NAV.filter((n) => can(role, n.action));
