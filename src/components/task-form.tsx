"use client";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { Field, inputCls } from "@/components/form-bits";
import { MemberSearchSelect } from "@/components/member-search-select";
import {
  DEPARTMENTS,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABEL,
  assignableProfilesFor,
  canChangeBuddy,
  type TaskActor,
  type TaskEventSummary,
  type TaskProfile,
  type TaskRow,
} from "@/lib/tasks";
import type { FormState } from "@/app/(admin)/form-state";

type Props = {
  action: (prev: FormState, form: FormData) => Promise<FormState>;
  actor: TaskActor;
  profiles: TaskProfile[];
  events: TaskEventSummary[];
  initial?: Partial<TaskRow>;
  defaultEventId?: number | null;
  submitLabel: string;
  cancelHref?: string;
};

export function TaskForm({
  action,
  actor,
  profiles,
  events,
  initial,
  defaultEventId = null,
  submitLabel,
  cancelHref,
}: Props) {
  const [state, run, pending] = useActionState(action, { errors: {} } as FormState);
  const err = state.errors;

  // Plain members who are event coordinators can only create/edit tasks inside their coordinated events.
  const coordinatorOnly = actor.taskRole === "member" && actor.coordinatedEventIds.length > 0;
  const selectableEvents = useMemo(
    () =>
      coordinatorOnly
        ? events.filter((e) => actor.coordinatedEventIds.includes(e.id))
        : events,
    [coordinatorOnly, events, actor.coordinatedEventIds],
  );

  const initialEventId =
    initial?.event_id !== undefined
      ? initial.event_id
      : defaultEventId !== null
        ? defaultEventId
        : coordinatorOnly
          ? (selectableEvents[0]?.id ?? null)
          : null;

  const [eventIdStr, setEventIdStr] = useState(initialEventId ? String(initialEventId) : "");
  const selectedEventId = eventIdStr ? Number(eventIdStr) : null;

  const assignableProfiles = useMemo(
    () => assignableProfilesFor(actor, selectedEventId, profiles),
    [actor, selectedEventId, profiles],
  );

  // Key changes when assignable pool changes so an ineligible assignee resets safely.
  const poolKey = `${selectedEventId ?? "none"}:${assignableProfiles.length}`;

  const defaultDept = initial?.department ?? "";
  const defaultAssignee = initial?.assignee ?? "";
  const defaultBuddy = initial?.buddy ?? "";
  const buddyLocked = Boolean(
    initial &&
      initial.assignee !== undefined &&
      initial.created_by !== undefined &&
      initial.status !== undefined &&
      !canChangeBuddy(actor, {
        assignee: initial.assignee,
        created_by: initial.created_by,
        status: initial.status,
      }),
  );

  return (
    <form action={run} className="space-y-5">
      {state.message && (
        <p role="alert" className="border-2 border-clay-deep p-3 text-sm text-clay-deep">
          {state.message}
        </p>
      )}

      <Field label="Title" error={err.title}>
        <input
          name="title"
          defaultValue={initial?.title ?? ""}
          required
          minLength={3}
          maxLength={160}
          placeholder="e.g. Wire Blind Build dataset download links"
          className={inputCls}
        />
      </Field>

      <Field label="Description & context" hint="Keep it brief — acceptance criteria, links, deliverables." error={err.description}>
        <textarea
          name="description"
          defaultValue={initial?.description ?? ""}
          rows={4}
          maxLength={4000}
          className={`${inputCls} h-auto py-2`}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Linked event"
          hint={
            coordinatorOnly
              ? "Required: as an Event Coordinator you can create cross-dept tasks for your event."
              : "Optional. Coordinators for that event can monitor and manage linked tasks."
          }
          error={err.event_id}
        >
          <select
            name="event_id"
            value={eventIdStr}
            onChange={(e) => setEventIdStr(e.target.value)}
            required={coordinatorOnly}
            className={inputCls}
          >
            {!coordinatorOnly && <option value="">No specific event</option>}
            {selectableEvents.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label="Department"
          hint="Leave blank for a club-wide task anyone can claim."
          error={err.department}
        >
          <select name="department" defaultValue={defaultDept} className={inputCls}>
            <option value="">Club-wide (any department)</option>
            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </Field>

        <div>
          <MemberSearchSelect
            key={poolKey}
            name="assignee"
            label="Assignee (single owner)"
            profiles={assignableProfiles}
            defaultValue={
              assignableProfiles.some((p) => p.github_username === defaultAssignee.toLowerCase())
                ? defaultAssignee
                : ""
            }
            emptyLabel="Leave open (first-come, first-serve)"
            placeholder="Search assignee…"
          />
          {actor.taskRole === "lead" && !actor.coordinatedEventIds.includes(selectedEventId ?? -1) && (
            <p className="mt-1 text-xs text-ink/60">
              Dept leads can assign directly to themselves or their department. Leave open to request help from another department.
            </p>
          )}
          {err.assignee && <p className="mt-1 text-xs text-clay-deep">{err.assignee}</p>}
        </div>

        <div>
          <MemberSearchSelect
            name="buddy"
            label="Task buddy (optional follow-up)"
            profiles={profiles}
            defaultValue={defaultBuddy}
            disabled={buddyLocked}
            emptyLabel="No task buddy"
            placeholder="Search any department…"
          />
          <p className="mt-1 text-xs text-ink/60">
            {buddyLocked
              ? "Locked: this task was assigned to you by someone else, so only they (or another lead/board member) can change the task buddy."
              : "Can be from any department; sees the task and posts short follow-up notes."}
          </p>
          {err.buddy && <p className="mt-1 text-xs text-clay-deep">{err.buddy}</p>}
        </div>

        <Field label="Priority" error={err.priority}>
          <select name="priority" defaultValue={initial?.priority ?? "normal"} className={inputCls}>
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {TASK_PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Due date (optional)" error={err.due_date}>
          <input type="date" name="due_date" defaultValue={initial?.due_date ?? ""} className={inputCls} />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-4 border-t-2 border-ink pt-5">
        <button
          type="submit"
          disabled={pending}
          className="h-11 bg-ink px-6 font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50"
        >
          {pending ? "Saving…" : submitLabel}
        </button>
        {cancelHref && (
          <Link href={cancelHref} className="text-sm underline underline-offset-4 hover:text-clay-deep">
            Cancel
          </Link>
        )}
      </div>
    </form>
  );
}
