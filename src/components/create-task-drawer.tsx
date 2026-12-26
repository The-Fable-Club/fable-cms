"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { EventSearchSelect } from "@/components/event-search-select";
import { MemberSearchSelect } from "@/components/member-search-select";
import {
  assignableProfilesFor,
  canSuggestCrossDept,
  DEPARTMENTS,
  isCoordinatorFor,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABEL,
  type Department,
  type TaskActor,
  type TaskEventSummary,
  type TaskProfile,
} from "@/lib/tasks";
import { createTaskAction, type CreateTaskState } from "@/app/(admin)/tasks/actions";

export function CreateTaskDrawer({
  actor,
  profiles,
  events,
}: {
  actor: TaskActor;
  profiles: TaskProfile[];
  events: TaskEventSummary[];
}) {
  const canPickGeneral = actor.taskRole === "board" || actor.taskRole === "lead";
  const selectableEvents = useMemo(
    () =>
      canPickGeneral
        ? events
        : events.filter((e) => actor.coordinatedEventIds.includes(e.id)),
    [canPickGeneral, events, actor.coordinatedEventIds],
  );
  const initialEventId = !canPickGeneral && selectableEvents[0] ? String(selectableEvents[0].id) : "";

  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(1);
  const [handledCreatedId, setHandledCreatedId] = useState<number | undefined>(undefined);
  const [selectedEvent, setSelectedEvent] = useState(initialEventId);
  const [selectedDept, setSelectedDept] = useState<Department | "">("");
  const [selectedAssignee, setSelectedAssignee] = useState("");
  const [allowImmediateClaim, setAllowImmediateClaim] = useState(true);

  const [state, action, pending] = useActionState(createTaskAction, {
    ok: false,
    message: null,
    errors: {},
  } as CreateTaskState);
  const [transPending, startTransition] = useTransition();
  const busy = pending || transPending;

  if (state.ok && state.createdId && state.createdId !== handledCreatedId) {
    setHandledCreatedId(state.createdId);
    setFormKey((k) => k + 1);
    setSelectedEvent(initialEventId);
    setSelectedDept("");
    setSelectedAssignee("");
    setAllowImmediateClaim(true);
    setOpen(false);
  }

  const parsedEventId = selectedEvent ? Number(selectedEvent) : null;
  const parsedDept: Department | null = selectedDept === "" ? null : selectedDept;
  const eligibleAssignees = useMemo(
    () => assignableProfilesFor(actor, parsedEventId, profiles, parsedDept),
    [actor, parsedEventId, profiles, parsedDept],
  );
  const effectiveAssignee = eligibleAssignees.some((p) => p.github_username.toLowerCase() === selectedAssignee.toLowerCase())
    ? selectedAssignee
    : "";
  const hasFullAssignAccess = actor.taskRole === "board" || isCoordinatorFor(actor, parsedEventId);
  const isCrossDeptProposal = canSuggestCrossDept(actor, parsedEventId, parsedDept);

  const canLeadDirectOpen =
    effectiveAssignee === "" &&
    selectedDept !== "" &&
    actor.taskRole === "lead" &&
    actor.department === selectedDept;
  const startsInDeptTriage = selectedDept !== "" && (isCrossDeptProposal || (effectiveAssignee === "" && !canLeadDirectOpen));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="h-11 bg-ink px-5 text-sm font-medium text-paper transition-colors hover:bg-clay-deep"
        >
          {open ? "Close new task" : "+ New task"}
        </button>
        {state.ok && state.message && !open && (
          <p role="status" className="border-2 border-ink bg-paper-raised px-3 py-2 text-sm">
            {state.message}{" "}
            {state.createdId && (
              <Link href={`/tasks/${state.createdId}`} className="ml-2 underline underline-offset-4 hover:text-clay-deep">
                View details →
              </Link>
            )}
          </p>
        )}
      </div>

      {open && (
        <form
          key={formKey}
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            startTransition(() => action(fd));
          }}
          className="space-y-4 border-2 border-ink bg-paper p-5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-ink/20 pb-3">
            <h2 className="text-lg font-semibold">Create a task</h2>
            <span className="font-mono text-xs uppercase tracking-wider text-ink/60">
              {hasFullAssignAccess
                ? "Cross-department assignment enabled"
                : "Dept Lead scope (assign own dept, or suggest in another dept for their Lead)"}
            </span>
          </div>

          {state.message && !state.ok && (
            <p role="alert" className="border-2 border-clay-deep p-3 text-sm text-clay-deep">
              {state.message}
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Title</span>
              <input
                name="title"
                required
                minLength={3}
                maxLength={160}
                placeholder="Update Blind Build hero banner on website"
                className="mt-1 h-11 w-full border-2 border-ink bg-paper px-3 text-sm"
              />
              {state.errors.title && <span className="mt-1 block text-xs text-clay-deep">{state.errors.title}</span>}
            </label>

            <div>
              <EventSearchSelect
                key={`event-${formKey}`}
                name="event_id"
                label="Event"
                events={selectableEvents}
                defaultValue={selectedEvent}
                allowGeneral={canPickGeneral}
                onValueChange={setSelectedEvent}
              />
              {state.errors.event_id && <span className="mt-1 block text-xs text-clay-deep">{state.errors.event_id}</span>}
            </div>

            <label className="block">
              <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Department</span>
              <select
                name="department"
                value={selectedDept}
                onChange={(e) => setSelectedDept(e.target.value as Department | "")}
                className="mt-1 h-11 w-full border-2 border-ink bg-paper px-2 text-sm"
              >
                <option value="">Club-wide (any department)</option>
                {DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              {state.errors.department && <span className="mt-1 block text-xs text-clay-deep">{state.errors.department}</span>}
            </label>

            <div>
              <MemberSearchSelect
                key={`assignee-${formKey}-${selectedEvent}-${selectedDept}-${eligibleAssignees.length}`}
                name="assignee"
                label={isCrossDeptProposal ? `Suggest ${selectedDept} assignee (optional)` : "Assign to (optional)"}
                profiles={eligibleAssignees}
                defaultValue={effectiveAssignee}
                disabled={eligibleAssignees.length === 0}
                emptyLabel={
                  eligibleAssignees.length === 0 && selectedDept
                    ? `Unassigned (sent to ${selectedDept} triage)`
                    : isCrossDeptProposal
                      ? `No suggestion (send to ${selectedDept} triage)`
                      : "Leave unassigned (open / triage)"
                }
                placeholder={selectedDept ? `Search ${selectedDept} members & leads…` : "Search anyone in club…"}
                onValueChange={setSelectedAssignee}
              />
              {isCrossDeptProposal && (
                <p className="mt-1 text-xs text-ink/65">
                  Choosing someone suggests them to {selectedDept}&apos;s Lead — the task remains in {selectedDept} triage until their Lead approves, assigns someone else, or opens it to claim.
                </p>
              )}
              {state.errors.assignee && <span className="mt-1 block text-xs text-clay-deep">{state.errors.assignee}</span>}
            </div>

            <div>
              <MemberSearchSelect
                key={`buddy-${formKey}`}
                name="buddy"
                label="Task buddy (optional follow-up)"
                profiles={profiles}
                emptyLabel="No buddy"
                placeholder="Search any CMS member…"
              />
              {state.errors.buddy && <span className="mt-1 block text-xs text-clay-deep">{state.errors.buddy}</span>}
            </div>

            <label className="block">
              <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Priority</span>
              <select name="priority" defaultValue="normal" className="mt-1 h-11 w-full border-2 border-ink bg-paper px-2 text-sm">
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {TASK_PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Due date (optional)</span>
              <input type="date" name="due_date" className="mt-1 h-11 w-full border-2 border-ink bg-paper px-3 text-sm" />
              {state.errors.due_date && <span className="mt-1 block text-xs text-clay-deep">{state.errors.due_date}</span>}
            </label>

            <label className="block sm:col-span-2">
              <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Brief / context (optional)</span>
              <textarea
                name="description"
                rows={3}
                maxLength={4000}
                placeholder="Short scope, links, or deliverable expectations…"
                className="mt-1 w-full border-2 border-ink bg-paper p-3 text-sm"
              />
              {state.errors.description && <span className="mt-1 block text-xs text-clay-deep">{state.errors.description}</span>}
            </label>
          </div>

          {canLeadDirectOpen && (
            <label className="flex items-start gap-2 border-2 border-ink/30 bg-paper-raised p-3 text-xs">
              <input
                type="checkbox"
                checked={allowImmediateClaim}
                onChange={(e) => setAllowImmediateClaim(e.target.checked)}
                className="mt-0.5 size-4 accent-[var(--color-clay-deep)]"
              />
              <span>
                <strong>Open for immediate claiming by {selectedDept}.</strong> Untick to collect{" "}
                <em>Show interest</em> responses first before assigning or opening it.
              </span>
            </label>
          )}
          <input
            type="hidden"
            name="is_claimable"
            value={
              effectiveAssignee
                ? "false"
                : selectedDept === ""
                  ? "true"
                  : canLeadDirectOpen
                    ? allowImmediateClaim
                      ? "true"
                      : "false"
                    : "false"
            }
          />

          {startsInDeptTriage && (
            <p className="border-2 border-dashed border-ink/40 bg-paper-raised p-3 text-xs text-ink/80">
              {isCrossDeptProposal && effectiveAssignee !== ""
                ? <>This task will start in <strong>{selectedDept}</strong> triage with your suggested assignee: <strong>{selectedDept}&apos;s Lead</strong> can approve them, pick someone else, or open it for claiming.</>
                : <>This task will start in <strong>{selectedDept}</strong> triage: members can click <em>Show interest</em> while the department Lead assigns someone or opens it for claiming.</>}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3 border-t border-ink/20 pt-3">
            <button
              type="submit"
              disabled={busy}
              className="h-11 bg-ink px-6 text-sm font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50"
            >
              {busy ? "Creating…" : "Create task"}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-11 border-2 border-ink px-4 text-sm hover:bg-paper-raised"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
