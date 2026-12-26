"use client";

import { useState } from "react";
import { MemberSearchSelect } from "@/components/member-search-select";
import { MAX_EVENT_COORDINATORS, TASK_ROLE_LABEL, type TaskProfile } from "@/lib/tasks";

/**
 * In-form Event Coordinators picker (0-2 CMS members).
 * - Editable by Creator ONLY on new event creation (`/events/new`, `isNew = true`).
 * - Read-only for Creator on existing events (`/events/[id]`, `isNew = false`).
 * - Editable by CMS Admin and Owner on both new and existing events.
 */
export function EventCoordinatorsField({
  profiles,
  initialUsernames,
  canEdit,
  isNew,
  canAssignSelf,
  currentUsername,
  error,
}: {
  profiles: TaskProfile[];
  initialUsernames: string[];
  canEdit: boolean;
  isNew: boolean;
  canAssignSelf: boolean;
  currentUsername: string;
  error?: string;
}) {
  const meLower = currentUsername.toLowerCase();
  const [selected, setSelected] = useState<string[]>(() =>
    [...new Set(initialUsernames.map((u) => u.toLowerCase()))].slice(0, MAX_EVENT_COORDINATORS),
  );

  const byUsername = new Map(profiles.map((p) => [p.github_username.toLowerCase(), p]));
  const full = selected.length >= MAX_EVENT_COORDINATORS;
  const disabledReasons = canAssignSelf
    ? undefined
    : new Map<string, string>([[meLower, "You cannot put yourself"]]);

  function addCoordinator(username: string) {
    const clean = username.trim().toLowerCase();
    if (!clean || selected.includes(clean) || selected.length >= MAX_EVENT_COORDINATORS) return;
    if (!canAssignSelf && clean === meLower) return;
    setSelected((prev) => [...prev, clean]);
  }

  function removeCoordinator(username: string) {
    setSelected((prev) => prev.filter((u) => u !== username));
  }

  return (
    <fieldset className="space-y-3 border-2 border-ink p-4">
      <legend className="px-2 font-mono text-xs uppercase tracking-widest text-ink/60">
        Event coordinators ({selected.length}/{MAX_EVENT_COORDINATORS})
      </legend>

      <p className="text-xs text-ink/60">
        {canEdit
          ? isNew
            ? canAssignSelf
              ? "Optional. Assign up to 2 event coordinators who can create, assign, review, and manage tasks across all departments for this event. (CMS only — never shown on the public site.)"
              : "Optional. Assign up to 2 teammates as event coordinators (non-admins/non-owners cannot add themselves). (CMS only — never shown on the public site.)"
            : "Up to 2 event coordinators can create, assign, review, and manage tasks across all departments for this event. Changes save when you click Save below. (CMS only.)"
          : "Read-only: only CMS Admins and Owners can modify event coordinators on an existing event."}
      </p>

      {canEdit &&
        selected.map((username) => (
          <input key={username} type="hidden" name="coordinators" value={username} />
        ))}

      {selected.length === 0 ? (
        <p className="text-sm text-ink/60">No event coordinators assigned.</p>
      ) : (
        <ul className="divide-y divide-ink/20 border-y border-ink/20">
          {selected.map((username) => {
            const p = byUsername.get(username);
            return (
              <li key={username} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <div className="min-w-0">
                  <span className="font-medium">{p?.display_name || `@${username}`}</span>
                  {p?.display_name && (
                    <span className="ml-1.5 font-mono text-xs text-ink/50">@{username}</span>
                  )}
                  <span className="ml-2 bg-ink/10 px-1.5 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider text-ink/70">
                    {p?.department ?? (p ? TASK_ROLE_LABEL[p.task_role] : "Member")}
                  </span>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => removeCoordinator(username)}
                    className="text-xs underline underline-offset-4 hover:text-clay-deep"
                  >
                    Remove
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canEdit && (
        <MemberSearchSelect
          name="_coordinator_picker"
          label={full ? "Coordinator limit reached (2/2)" : "Add coordinator"}
          profiles={profiles}
          exclude={selected}
          disabledReasons={disabledReasons}
          disabled={full}
          resetOnPick
          placeholder="Search CMS members by name, @handle, or department…"
          onValueChange={addCoordinator}
        />
      )}

      {error && (
        <p role="alert" className="text-xs text-clay-deep">
          {error}
        </p>
      )}
    </fieldset>
  );
}
