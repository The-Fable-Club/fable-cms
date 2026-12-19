"use client";

import { useActionState, useState } from "react";
import { DEPARTMENTS, TASK_ROLES, TASK_ROLE_LABEL, type TaskProfile, type TaskRole } from "@/lib/tasks";
import { saveTaskProfileAction, type RosterRowState } from "@/app/(admin)/tasks/team/actions";

export function TaskProfileRowForm({ profile }: { profile: TaskProfile }) {
  const [state, action, pending] = useActionState<RosterRowState, FormData>(saveTaskProfileAction, {
    ok: false,
    message: null,
  });
  const [role, setRole] = useState<TaskRole>(profile.task_role);

  return (
    <li className="px-3 py-4">
      <form action={action} className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="github_username" value={profile.github_username} />

        <div className="min-w-44 flex-1">
          <p className="font-medium">@{profile.github_username}</p>
          <input
            name="display_name"
            defaultValue={profile.display_name}
            maxLength={80}
            placeholder="Display name (optional)"
            aria-label={`Display name for ${profile.github_username}`}
            className="mt-1 block h-9 w-full border-2 border-ink bg-paper px-2 text-sm"
          />
        </div>

        <label className="block">
          <span className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Club Role</span>
          <select
            name="task_role"
            value={role}
            onChange={(e) => setRole(e.target.value as TaskRole)}
            aria-label={`Task role for ${profile.github_username}`}
            className="mt-1 block h-9 border-2 border-ink bg-paper px-2 text-sm"
          >
            {TASK_ROLES.map((r) => (
              <option key={r} value={r}>
                {TASK_ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </label>

        <label className="block min-w-52">
          <span className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">
            Department{role === "lead" ? " (required)" : ""}
          </span>
          <select
            name="department"
            defaultValue={profile.department ?? ""}
            disabled={role === "board"}
            aria-label={`Department for ${profile.github_username}`}
            className="mt-1 block h-9 w-full border-2 border-ink bg-paper px-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
          >
            <option value="">{role === "board" ? "All departments (Board)" : "None / Unassigned"}</option>
            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>

        <button
          type="submit"
          disabled={pending}
          className="h-9 bg-ink px-4 text-sm font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50"
        >
          {pending ? "Saving…" : "Save"}
        </button>
      </form>
      {state.message && (
        <p role={state.ok ? "status" : "alert"} className={`mt-2 text-xs ${state.ok ? "text-ink/70" : "text-clay-deep"}`}>
          {state.message}
        </p>
      )}
    </li>
  );
}
