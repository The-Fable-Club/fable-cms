"use client";

import Link from "next/link";
import { useActionState } from "react";
import { MemberSearchSelect } from "@/components/member-search-select";
import { MAX_EVENT_COORDINATORS, TASK_ROLE_LABEL, type EventCoordinator, type TaskProfile } from "@/lib/tasks";
import {
  assignCoordinatorAction,
  removeCoordinatorAction,
  type CoordinatorActionState,
} from "@/app/(admin)/events/[id]/coordinator-actions";

export function EventCoordinatorsPanel({
  eventId,
  coordinators,
  profiles,
  canManage,
}: {
  eventId: number;
  coordinators: EventCoordinator[];
  profiles: TaskProfile[];
  canManage: boolean;
}) {
  const boundAssign = assignCoordinatorAction.bind(null, eventId);
  const [state, action, pending] = useActionState<CoordinatorActionState, FormData>(boundAssign, {
    ok: false,
    message: null,
  });

  const byUsername = new Map(profiles.map((p) => [p.github_username.toLowerCase(), p]));
  const assignedNames = coordinators.map((c) => c.github_username);
  const full = coordinators.length >= MAX_EVENT_COORDINATORS;

  return (
    <section className="space-y-4 border-2 border-ink p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">Event coordinators ({coordinators.length}/{MAX_EVENT_COORDINATORS})</h2>
          <p className="text-sm text-ink/60">
            Assigned coordinators can create, assign, review, and monitor tasks across all departments for this event only. Only CMS Admins and Owners can change this list.
          </p>
        </div>
        <Link
          href={`/tasks?tab=all&event=${eventId}`}
          className="text-sm font-medium underline underline-offset-4 hover:text-clay-deep"
        >
          View event tasks →
        </Link>
      </div>

      {coordinators.length === 0 ? (
        <p className="text-sm text-ink/60">No event coordinators assigned yet.</p>
      ) : (
        <ul className="divide-y divide-ink/20 border-y border-ink/20">
          {coordinators.map((c) => {
            const p = byUsername.get(c.github_username.toLowerCase());
            return (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <span className="font-medium">
                    {p?.display_name || `@${c.github_username}`}
                  </span>
                  {p?.display_name && (
                    <span className="ml-1.5 font-mono text-xs text-ink/50">@{c.github_username}</span>
                  )}
                  <span className="ml-2 bg-ink/10 px-1.5 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider text-ink/70">
                    {p?.department ?? (p ? TASK_ROLE_LABEL[p.task_role] : "Member")}
                  </span>
                </div>
                {canManage && (
                  <form action={removeCoordinatorAction.bind(null, eventId)}>
                    <input type="hidden" name="github_username" value={c.github_username} />
                    <button
                      type="submit"
                      className="text-xs underline underline-offset-4 hover:text-clay-deep"
                    >
                      Remove
                    </button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canManage && (
        <form action={action} className="flex flex-wrap items-end gap-3">
          <div className="min-w-64 flex-1">
            <MemberSearchSelect
              name="github_username"
              label="Add coordinator"
              profiles={profiles}
              exclude={assignedNames}
              disabled={full}
              placeholder="Search CMS members by name, @handle, or dept…"
            />
          </div>
          <button
            type="submit"
            disabled={pending || full}
            className="h-11 bg-ink px-5 text-sm font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50"
          >
            {full ? "Max 2 assigned" : pending ? "Assigning…" : "Assign"}
          </button>
        </form>
      )}

      {state.message && (
        <p role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-ink/80" : "text-clay-deep"}`}>
          {state.message}
        </p>
      )}
    </section>
  );
}
