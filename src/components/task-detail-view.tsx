"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { EventSearchSelect } from "@/components/event-search-select";
import { MemberSearchSelect } from "@/components/member-search-select";
import { TaskPoolActions } from "@/components/task-pool-actions";
import {
  allowedReviewDecisions,
  assignableProfilesFor,
  canAddTaskNote,
  canChangeBuddy,
  canClaimTask,
  canDirectAssignTask,
  canManageTask,
  canOpenToClaim,
  canReleaseTask,
  canShowBuddyInterest,
  canShowInterest,
  canSubmitForReview,
  canSuggestCrossDept,
  DEPARTMENTS,
  eventTasksHref,
  hasOversightTabs,
  isActiveStatus,
  isOverdue,
  shortProfileName,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABEL,
  TASK_STATUS_LABEL,
  TASK_UPDATE_LABEL,
  todayIst,
  type Department,
  type ReviewDecision,
  type TaskActor,
  type TaskEventSummary,
  type TaskInterestRow,
  type TaskProfile,
  type TaskRow,
  type TaskUpdateRow,
} from "@/lib/tasks";
import {
  addTaskNoteAction,
  assignBuddyAction,
  releaseTaskAction,
  reviewTaskAction,
  submitReviewAction,
  toggleBuddyInterestAction,
  updateTaskDetailsAction,
  type DetailActionState,
} from "@/app/(admin)/tasks/[id]/actions";

function PersonInline({ username, profiles }: { username: string; profiles: ReadonlyMap<string, TaskProfile> }) {
  const p = profiles.get(username.toLowerCase());
  const name = p?.display_name?.trim();
  return (
    <span className="font-medium text-ink">
      {name || `@${username}`}
      {name && <span className="ml-1 font-mono text-[0.7rem] font-normal text-ink/50">@{username}</span>}
    </span>
  );
}

function fmtIst(iso: string | null) {
  if (!iso) return "";
  return `${new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Kolkata" })} IST`;
}

const DECISION_UI: Record<ReviewDecision, { label: string; cls: string }> = {
  approve: { label: "Approve & close (done)", cls: "bg-ink text-paper hover:bg-clay-deep" },
  request_changes: { label: "Request changes", cls: "border-2 border-ink bg-paper text-ink hover:bg-paper-raised" },
  unassign: { label: "Un-assign to open", cls: "border-2 border-ink bg-paper text-ink hover:bg-paper-raised" },
  cancel: { label: "Cancel task", cls: "border-2 border-clay-deep bg-paper text-clay-deep hover:bg-clay-deep hover:text-paper" },
  reopen: { label: "Reopen task to open", cls: "bg-ink text-paper hover:bg-clay-deep" },
};

function EditTaskSection({
  task,
  actor,
  profiles,
  events,
}: {
  task: TaskRow;
  actor: TaskActor;
  profiles: TaskProfile[];
  events: TaskEventSummary[];
}) {
  const initialCrossDeptProposal = canSuggestCrossDept(actor, task.event_id, task.department) && task.assignee === null;
  const initialAssignee = task.assignee ?? (initialCrossDeptProposal ? task.suggested_assignee ?? "" : "");

  const [open, setOpen] = useState(false);
  const [openSeq, setOpenSeq] = useState(0);
  const [dept, setDept] = useState<Department | "">(task.department ?? "");
  const [eventId, setEventId] = useState(task.event_id != null ? String(task.event_id) : "");
  const [assignee, setAssignee] = useState(initialAssignee);
  const [handledSaveAt, setHandledSaveAt] = useState<string | null>(null);
  const editAct = updateTaskDetailsAction.bind(null, task.id);
  const [state, action, pending] = useActionState(editAct, { ok: false, message: null, errors: {} } as DetailActionState);
  const [transPending, startTransition] = useTransition();
  const busy = pending || transPending;

  if (state.ok && task.updated_at !== handledSaveAt && !busy) {
    setHandledSaveAt(task.updated_at);
    setOpen(false);
  }

  function handleToggle() {
    if (!open) {
      const cross = canSuggestCrossDept(actor, task.event_id, task.department) && task.assignee === null;
      setDept(task.department ?? "");
      setEventId(task.event_id != null ? String(task.event_id) : "");
      setAssignee(task.assignee ?? (cross ? task.suggested_assignee ?? "" : ""));
      setOpenSeq((n) => n + 1);
      setOpen(true);
    } else {
      setOpen(false);
    }
  }

  const parsedEv = eventId ? Number(eventId) : null;
  const parsedDept: Department | null = dept === "" ? null : dept;
  const isCrossDeptProposal = canSuggestCrossDept(actor, parsedEv, parsedDept) && task.assignee === null;
  const isCrossDeptLockedReassign = canSuggestCrossDept(actor, parsedEv, parsedDept) && task.assignee !== null;
  const eligibleAssignees = useMemo(
    () =>
      isCrossDeptLockedReassign
        ? profiles.filter((p) => p.github_username.toLowerCase() === task.assignee?.toLowerCase())
        : assignableProfilesFor(actor, parsedEv, profiles, parsedDept),
    [actor, parsedEv, profiles, parsedDept, isCrossDeptLockedReassign, task.assignee],
  );
  // The current assignee stays selected while the department is unchanged, even if this person could not pick them afresh.
  const current = parsedDept === task.department ? task.assignee?.toLowerCase() : undefined;
  const pickerProfiles =
    current && !eligibleAssignees.some((p) => p.github_username.toLowerCase() === current)
      ? [...eligibleAssignees, ...profiles.filter((p) => p.github_username.toLowerCase() === current)]
      : eligibleAssignees;
  const effectiveAssignee =
    assignee.toLowerCase() === current || eligibleAssignees.some((p) => p.github_username.toLowerCase() === assignee.toLowerCase())
      ? assignee
      : "";
  const allowBuddyChange = canChangeBuddy(actor, task);
  const canPickGeneral = actor.taskRole === "board" || actor.taskRole === "lead";
  const selectableEvents = canPickGeneral ? events : events.filter((e) => actor.coordinatedEventIds.includes(e.id));
  const fieldErr = state.errors ?? {};

  return (
    <section className="border-2 border-ink/40 bg-paper p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-mono text-xs uppercase tracking-widest text-ink/70">Task settings &amp; assignment</h2>
        <button
          type="button"
          onClick={handleToggle}
          className="h-9 border-2 border-ink px-3 text-xs font-medium hover:bg-ink hover:text-paper"
        >
          {open ? "Close editor" : "Edit task"}
        </button>
      </div>

      {state.message && (
        <p role={state.ok ? "status" : "alert"} className={`mt-3 text-xs ${state.ok ? "text-ink/80" : "text-clay-deep"}`}>
          {state.message}
        </p>
      )}

      {open && (
        <form
          key={openSeq}
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            startTransition(() => action(fd));
          }}
          className="mt-4 space-y-4 border-t border-ink/20 pt-4"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Title</span>
              <input
                name="title"
                defaultValue={task.title}
                required
                minLength={3}
                maxLength={160}
                aria-invalid={fieldErr.title ? true : undefined}
                className="mt-1 h-11 w-full border-2 border-ink bg-paper px-3 text-sm"
              />
              {fieldErr.title && <span className="mt-1 block text-xs text-clay-deep">{fieldErr.title}</span>}
            </label>

            <div>
              <EventSearchSelect
                key={`edit-event-${openSeq}`}
                name="event_id"
                label="Event"
                events={selectableEvents}
                defaultValue={eventId}
                allowGeneral={canPickGeneral}
                onValueChange={setEventId}
              />
              {fieldErr.event_id && <span className="mt-1 block text-xs text-clay-deep">{fieldErr.event_id}</span>}
            </div>

            <label className="block">
              <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Department</span>
              <select
                name="department"
                value={dept}
                onChange={(e) => setDept(e.target.value as Department | "")}
                className="mt-1 h-11 w-full border-2 border-ink bg-paper px-2 text-sm"
              >
                <option value="">Club-wide (any department)</option>
                {DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              {fieldErr.department && <span className="mt-1 block text-xs text-clay-deep">{fieldErr.department}</span>}
            </label>

            <div>
              <MemberSearchSelect
                key={`edit-assignee-${openSeq}-${eventId}-${dept}-${eligibleAssignees.length}`}
                name="assignee"
                label={isCrossDeptProposal ? "Suggested assignee (pending Dept Lead)" : "Assignee"}
                profiles={pickerProfiles}
                defaultValue={effectiveAssignee}
                disabled={eligibleAssignees.length === 0}
                emptyLabel={dept ? `Unassigned (${dept} triage)` : "Unassigned (open pool)"}
                placeholder={dept ? `Search ${dept} members & leads…` : "Search anyone in club…"}
                onValueChange={setAssignee}
              />
              {isCrossDeptLockedReassign && (
                <p className="mt-1 text-[0.7rem] text-ink/60">
                  Only {parsedDept}&apos;s Lead, Event Coordinator, or Board can reassign directly (you can un-assign to return it to triage).
                </p>
              )}
              {fieldErr.assignee && <span className="mt-1 block text-xs text-clay-deep">{fieldErr.assignee}</span>}
            </div>

            <div>
              <MemberSearchSelect
                key={`edit-buddy-${openSeq}-${task.buddy ?? ""}`}
                name="buddy"
                label="Task buddy"
                profiles={profiles}
                defaultValue={task.buddy ?? ""}
                disabled={!allowBuddyChange}
                emptyLabel="No buddy"
              />
              {!allowBuddyChange && (
                <p className="mt-1 text-[0.7rem] text-ink/60">Only the assigner/Board or event coordinator can change the buddy on a task assigned to you.</p>
              )}
              {fieldErr.buddy && <span className="mt-1 block text-xs text-clay-deep">{fieldErr.buddy}</span>}
            </div>

            <label className="block">
              <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Priority</span>
              <select name="priority" defaultValue={task.priority} className="mt-1 h-11 w-full border-2 border-ink bg-paper px-2 text-sm">
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {TASK_PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
              {fieldErr.priority && <span className="mt-1 block text-xs text-clay-deep">{fieldErr.priority}</span>}
            </label>

            <label className="block">
              <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Due date</span>
              <input
                type="date"
                name="due_date"
                defaultValue={task.due_date ?? ""}
                aria-invalid={fieldErr.due_date ? true : undefined}
                className="mt-1 h-11 w-full border-2 border-ink bg-paper px-3 text-sm"
              />
              {fieldErr.due_date && <span className="mt-1 block text-xs text-clay-deep">{fieldErr.due_date}</span>}
            </label>

            <label className="block sm:col-span-2">
              <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Description</span>
              <textarea
                name="description"
                defaultValue={task.description}
                rows={3}
                maxLength={4000}
                aria-invalid={fieldErr.description ? true : undefined}
                className="mt-1 w-full border-2 border-ink bg-paper p-3 text-sm"
              />
              {fieldErr.description && <span className="mt-1 block text-xs text-clay-deep">{fieldErr.description}</span>}
            </label>
          </div>

          <button type="submit" disabled={busy} className="h-11 bg-ink px-6 text-sm font-medium text-paper hover:bg-clay-deep disabled:opacity-50">
            {busy ? "Saving…" : "Save changes"}
          </button>
        </form>
      )}
    </section>
  );
}

export function TaskDetailView({
  task,
  actor,
  profiles,
  events,
  interests,
  updates,
  reopenConflict,
}: {
  task: TaskRow;
  actor: TaskActor;
  profiles: TaskProfile[];
  events: TaskEventSummary[];
  interests: TaskInterestRow[];
  updates: TaskUpdateRow[];
  reopenConflict?: { conflict: boolean; visibleId: number | null };
}) {
  const today = todayIst();
  const profileMap = new Map(profiles.map((p) => [p.github_username.toLowerCase(), p]));
  const ev = task.event_id ? events.find((e) => e.id === task.event_id) ?? null : null;
  const me = actor.username.toLowerCase();
  const overdue = isOverdue(task, today);

  const [submitState, submitAction, submitPending] = useActionState(submitReviewAction.bind(null, task.id), { ok: false, message: null });
  const [releaseState, releaseAction, releasePending] = useActionState(releaseTaskAction.bind(null, task.id), { ok: false, message: null });
  const [reviewState, reviewAction, reviewPending] = useActionState(reviewTaskAction.bind(null, task.id), { ok: false, message: null });
  const [noteState, noteAction, notePending] = useActionState(addTaskNoteAction.bind(null, task.id), { ok: false, message: null });
  const [buddyIntState, buddyIntAction, buddyIntPending] = useActionState(toggleBuddyInterestAction.bind(null, task.id), { ok: false, message: null });
  const [assignBuddyState, assignBuddyAct, assignBuddyPending] = useActionState(assignBuddyAction.bind(null, task.id), { ok: false, message: null });

  const claimableNow = canClaimTask(actor, task);
  const interestAllowed = canShowInterest(actor, task);
  const openToClaimAllowed = canOpenToClaim(actor, task);
  const manageAllowed = canManageTask(actor, task, profileMap);
  const directAssignAllowed = canDirectAssignTask(actor, task, profileMap);
  const allowBuddyChange = canChangeBuddy(actor, task);
  const showSuggested =
    task.status === "open" &&
    task.assignee === null &&
    task.suggested_assignee !== null &&
    (openToClaimAllowed || actor.taskRole === "board" || task.created_by.toLowerCase() === me);
  const decisions = allowedReviewDecisions(actor, task, profileMap, {
    hasConflict: reopenConflict?.conflict ?? false,
  });
  const showSubmit = canSubmitForReview(actor, task);
  const showRelease = canReleaseTask(actor, task);
  const showNoteForm = canAddTaskNote(actor, task, profileMap);
  const assigneeInterests = interests.filter((i) => i.kind === "assignee");
  const buddyInterests = interests.filter((i) => i.kind === "buddy");
  const hasShownInterest = assigneeInterests.some((i) => i.github_username === me);
  const hasBuddyInterest = buddyInterests.some((i) => i.github_username === me);
  const buddyInterestAllowed = canShowBuddyInterest(actor, task);
  const showBuddyInterestBox =
    isActiveStatus(task.status) &&
    task.buddy === null &&
    (buddyInterestAllowed || (buddyInterests.length > 0 && (manageAllowed || hasOversightTabs(actor))));
  const showInterestedList =
    !task.is_claimable &&
    task.status === "open" &&
    task.assignee === null &&
    (openToClaimAllowed || hasOversightTabs(actor)) &&
    assigneeInterests.length > 0;
  const eligibleQuickAssign =
    task.status === "open" && task.assignee === null && directAssignAllowed
      ? assignableProfilesFor(actor, task.event_id, profiles, task.department)
      : [];

  return (
    <div className="space-y-6">
      <div>
        <Link href="/tasks" className="text-sm underline underline-offset-4 hover:text-clay-deep">
          ← Back to Tasks
        </Link>
      </div>

      {/* Header */}
      <section className="space-y-3 border-2 border-ink bg-paper p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs uppercase tracking-wider">
            <span className="text-ink/50">#{task.id}</span>
            <span className={`px-2 py-0.5 ${task.status === "in_review" ? "bg-clay-deep text-paper" : task.status === "done" ? "bg-ink text-paper" : "bg-ink/10 text-ink"}`}>
              {TASK_STATUS_LABEL[task.status]}
            </span>
            {task.status === "open" && !task.is_claimable && (
              <span className="border border-dashed border-ink px-2 py-0.5">Awaiting Dept Triage</span>
            )}
            <span className={`px-2 py-0.5 ${task.priority === "urgent" || task.priority === "high" ? "bg-clay-deep text-paper" : "bg-ink/10 text-ink/70"}`}>
              {TASK_PRIORITY_LABEL[task.priority]}
            </span>
            <span className="bg-ink/10 px-2 py-0.5">{task.department ?? "Club-wide"}</span>
            {ev && (
              <Link href={eventTasksHref(actor, ev.id)} className="border border-ink/40 px-2 py-0.5 hover:bg-paper-raised">
                {ev.title}
                {ev.draft ? " (draft)" : ""}
              </Link>
            )}
          </div>
          {task.due_date && (
            <span className={`font-mono text-xs tabular-nums ${overdue ? "bg-clay-deep px-2 py-0.5 font-medium text-paper" : "text-ink/60"}`}>
              {overdue ? `OVERDUE · ${task.due_date}` : `Due ${task.due_date}`}
            </span>
          )}
        </div>

        <h1 className="text-2xl font-semibold">{task.title}</h1>
        {task.description && <p className="whitespace-pre-wrap text-sm text-ink/80">{task.description}</p>}

        <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-ink/15 pt-3 text-xs text-ink/70">
          <span>
            Assigned: {task.assignee ? <PersonInline username={task.assignee} profiles={profileMap} /> : <em>Unassigned</em>}
          </span>
          {showSuggested && task.suggested_assignee && (
            <span>
              Suggested: <PersonInline username={task.suggested_assignee} profiles={profileMap} />{" "}
              <em>(awaiting dept lead approval)</em>
            </span>
          )}
          <span>
            Buddy: {task.buddy ? <PersonInline username={task.buddy} profiles={profileMap} /> : <em>None</em>}
          </span>
          <span>
            Created by: <PersonInline username={task.created_by} profiles={profileMap} />
          </span>
          {task.completed_by && (
            <span>
              {task.status === "cancelled" ? "Cancelled" : "Closed"} by: <PersonInline username={task.completed_by} profiles={profileMap} />
              {task.completed_at ? ` (${fmtIst(task.completed_at)})` : ""}
            </span>
          )}
        </div>
      </section>

      {task.status === "done" && (
        <p role="status" className="border-2 border-ink bg-paper-raised p-4 text-sm font-medium">
          Completed and permanently locked. Closed tasks stay in club history and cannot be edited or reopened.
        </p>
      )}
      {task.status === "cancelled" && (
        <p role="status" className="border-2 border-dashed border-ink bg-paper-raised p-4 text-sm">
          {reopenConflict?.conflict ? (
            <>
              This cancelled task is locked and cannot be reopened because a matching non-cancelled task
              {reopenConflict.visibleId ? (
                <>
                  {" "}
                  (
                  <Link href={`/tasks/${reopenConflict.visibleId}`} className="underline underline-offset-4 hover:text-clay-deep">
                    #{reopenConflict.visibleId}
                  </Link>
                  )
                </>
              ) : null}{" "}
              already exists.
            </>
          ) : (
            "This task is cancelled and cannot be edited unless reopened back to open."
          )}
        </p>
      )}

      {task.review_note && (
        <section className="border-2 border-ink bg-paper-raised p-4 text-sm">
          <p className="font-mono text-xs uppercase tracking-widest text-ink/60">
            Latest deliverable / review submission {task.review_submitted_at ? `(${fmtIst(task.review_submitted_at)})` : ""}
          </p>
          <p className="mt-2 whitespace-pre-wrap">{task.review_note}</p>
          {task.review_url && (
            <a href={task.review_url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs underline underline-offset-4 hover:text-clay-deep">
              Open deliverable link ↗
            </a>
          )}
        </section>
      )}

      {/* Pool / Triage */}
      {task.status === "open" && task.assignee === null && (claimableNow || interestAllowed || openToClaimAllowed || eligibleQuickAssign.length > 0 || showInterestedList) && (
        <section className="space-y-3 border-2 border-ink bg-paper p-4">
          <h2 className="font-mono text-xs uppercase tracking-widest text-ink/70">Open pool &amp; triage</h2>
          {showInterestedList && (
            <p className="bg-paper-raised px-3 py-2 text-xs">
              <strong>Interested ({assigneeInterests.length}):</strong>{" "}
              {assigneeInterests.map((row, idx) => (
                <span key={row.id}>
                  {idx > 0 && ", "}
                  <PersonInline username={row.github_username} profiles={profileMap} />
                </span>
              ))}
            </p>
          )}
          <TaskPoolActions
            taskId={task.id}
            canClaim={claimableNow}
            canShowInterest={interestAllowed}
            hasShownInterest={hasShownInterest}
            canOpenToClaim={openToClaimAllowed}
            canQuickAssign={eligibleQuickAssign.length > 0}
            eligibleAssignees={eligibleQuickAssign}
            suggestedAssignee={directAssignAllowed ? task.suggested_assignee : null}
            suggestedAssigneeLabel={task.suggested_assignee ? shortProfileName(profileMap, task.suggested_assignee) : null}
          />
        </section>
      )}

      {/* Buddy volunteer / interest when no buddy is set */}
      {showBuddyInterestBox && (
        <section className="space-y-3 border-2 border-ink/50 bg-paper p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-mono text-xs uppercase tracking-widest text-ink/70">Task buddy</h2>
              <p className="mt-1 text-xs text-ink/65">
                No buddy is assigned yet to follow up on this task.
              </p>
            </div>
            {buddyInterestAllowed && (
              <form action={buddyIntAction}>
                <button
                  type="submit"
                  disabled={buddyIntPending}
                  className={`h-9 border-2 border-ink px-3 text-xs font-medium transition-colors disabled:opacity-50 ${
                    hasBuddyInterest ? "bg-ink text-paper hover:bg-clay-deep" : "bg-paper text-ink hover:bg-paper-raised"
                  }`}
                >
                  {buddyIntPending
                    ? "Updating…"
                    : hasBuddyInterest
                      ? "Interested to be buddy ✓ (withdraw)"
                      : "Show interest to be buddy"}
                </button>
              </form>
            )}
          </div>

          {buddyInterests.length > 0 && (manageAllowed || hasOversightTabs(actor)) && (
            <div className="space-y-2 border-t border-ink/15 pt-2.5 text-xs">
              <p className="font-medium text-ink/80">Volunteers to be buddy ({buddyInterests.length}):</p>
              <ul className="flex flex-wrap gap-2">
                {buddyInterests.map((row) => (
                  <li key={row.id} className="inline-flex items-center gap-2 border border-ink/30 bg-paper-raised px-2.5 py-1.5">
                    <PersonInline username={row.github_username} profiles={profileMap} />
                    {manageAllowed && allowBuddyChange && (
                      <form action={assignBuddyAct}>
                        <input type="hidden" name="buddy" value={row.github_username} />
                        <button
                          type="submit"
                          disabled={assignBuddyPending}
                          className="bg-ink px-2 py-0.5 text-[0.68rem] font-medium text-paper hover:bg-clay-deep disabled:opacity-50"
                        >
                          Assign as buddy
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {buddyIntState.message && (
            <p role={buddyIntState.ok ? "status" : "alert"} className={`text-xs ${buddyIntState.ok ? "text-ink/80" : "text-clay-deep"}`}>
              {buddyIntState.message}
            </p>
          )}
          {assignBuddyState.message && (
            <p role={assignBuddyState.ok ? "status" : "alert"} className={`text-xs ${assignBuddyState.ok ? "text-ink/80" : "text-clay-deep"}`}>
              {assignBuddyState.message}
            </p>
          )}
        </section>
      )}

      {/* Assignee Submit & Self-Release */}
      {(showSubmit || showRelease) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {showSubmit && (
            <form action={submitAction} className="space-y-3 border-2 border-ink bg-paper p-4">
              <h2 className="font-mono text-xs uppercase tracking-widest text-ink/70">Submit work for review</h2>
              <label className="block">
                <span className="text-xs text-ink/70">Summary of what you completed</span>
                <textarea name="note" required minLength={3} maxLength={1000} rows={3} placeholder="Implemented changes and verified locally…" className="mt-1 w-full border-2 border-ink bg-paper p-2.5 text-sm" />
              </label>
              <label className="block">
                <span className="text-xs text-ink/70">Link / PR / Doc URL (optional)</span>
                <input name="link" type="url" maxLength={500} placeholder="https://github.com/…" className="mt-1 h-10 w-full border-2 border-ink bg-paper px-3 text-sm" />
              </label>
              <button type="submit" disabled={submitPending} className="h-10 bg-ink px-5 text-xs font-medium text-paper hover:bg-clay-deep disabled:opacity-50">
                {submitPending ? "Submitting…" : "Mark ready for review"}
              </button>
              {submitState.message && (
                <p role={submitState.ok ? "status" : "alert"} className={`text-xs ${submitState.ok ? "text-ink/80" : "text-clay-deep"}`}>
                  {submitState.message}
                </p>
              )}
            </form>
          )}

          {showRelease && (
            <form action={releaseAction} className="space-y-3 border-2 border-ink/50 bg-paper p-4">
              <h2 className="font-mono text-xs uppercase tracking-widest text-ink/70">Release task back to open</h2>
              <label className="block">
                <span className="text-xs text-ink/70">Short reason (required)</span>
                <textarea name="note" required minLength={3} maxLength={500} rows={3} placeholder="Won't be able to take this up before the deadline…" className="mt-1 w-full border-2 border-ink bg-paper p-2.5 text-sm" />
              </label>
              <button type="submit" disabled={releasePending} className="h-10 border-2 border-ink px-4 text-xs font-medium hover:bg-ink hover:text-paper disabled:opacity-50">
                {releasePending ? "Releasing…" : "Release task"}
              </button>
              {releaseState.message && (
                <p role={releaseState.ok ? "status" : "alert"} className={`text-xs ${releaseState.ok ? "text-ink/80" : "text-clay-deep"}`}>
                  {releaseState.message}
                </p>
              )}
            </form>
          )}
        </div>
      )}

      {/* Dept Lead self-close lock notice */}
      {task.status === "in_review" && task.assignee?.toLowerCase() === me && task.created_by.toLowerCase() !== me && actor.taskRole === "lead" && !actor.coordinatedEventIds.includes(task.event_id ?? -1) && (
        <p className="border-2 border-dashed border-ink/50 bg-paper-raised p-3 text-xs text-ink/80">
          Assigned to you by <PersonInline username={task.created_by} profiles={profileMap} /> — the creator or Board reviews and closes this task.
        </p>
      )}

      {/* Review & Manage decisions (including cancelled reopen) */}
      {decisions.length > 0 && (
        <form action={reviewAction} className="space-y-3 border-2 border-ink bg-paper p-4">
          <h2 className="font-mono text-xs uppercase tracking-widest text-ink/70">
            {task.status === "cancelled" ? "Reopen cancelled task" : "Review & manage"}
          </h2>
          <label className="block">
            <span className="text-xs text-ink/70">
              Note / feedback {decisions.includes("request_changes") ? "(required for Request changes; optional otherwise)" : "(optional)"}
            </span>
            <input name="note" maxLength={500} placeholder="Short review comment or reason…"
              // Enter would press the first button, which closes or cancels the task
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
              className="mt-1 h-10 w-full border-2 border-ink bg-paper px-3 text-sm" />
          </label>
          <div className="flex flex-wrap gap-2">
            {decisions.map((d) => (
              <button
                key={d}
                type="submit"
                name="decision"
                value={d}
                disabled={reviewPending}
                className={`h-10 px-4 text-xs font-medium transition-colors disabled:opacity-50 ${DECISION_UI[d].cls}`}
              >
                {DECISION_UI[d].label}
              </button>
            ))}
          </div>
          {reviewState.message && (
            <p role={reviewState.ok ? "status" : "alert"} className={`text-xs ${reviewState.ok ? "text-ink/80" : "text-clay-deep"}`}>
              {reviewState.message}
            </p>
          )}
        </form>
      )}

      {manageAllowed && <EditTaskSection task={task} actor={actor} profiles={profiles} events={events} />}

      {/* Tracker Notes & Updates Timeline (newest first) */}
      <section className="space-y-4 border-2 border-ink bg-paper p-5">
        <h2 className="font-mono text-xs uppercase tracking-widest text-ink/70">Tracker updates ({updates.length})</h2>

        {showNoteForm && (
          <form action={noteAction} className="space-y-2 border-b-2 border-ink/20 pb-4">
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                name="body"
                required
                minLength={1}
                maxLength={500}
                placeholder={task.buddy?.toLowerCase() === me && task.assignee?.toLowerCase() !== me ? "Add buddy follow-up note…" : "Add short progress update…"}
                className="h-10 border-2 border-ink bg-paper px-3 text-sm sm:col-span-2"
              />
              <input
                name="link"
                type="url"
                maxLength={500}
                placeholder="Optional https:// link"
                className="h-10 border-2 border-ink bg-paper px-3 text-sm"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" disabled={notePending} className="h-9 bg-ink px-4 text-xs font-medium text-paper hover:bg-clay-deep disabled:opacity-50">
                {notePending ? "Posting…" : task.buddy?.toLowerCase() === me && task.assignee?.toLowerCase() !== me ? "Post follow-up" : "Post note"}
              </button>
              {noteState.message && !noteState.ok && (
                <span role="alert" className="text-xs text-clay-deep">{noteState.message}</span>
              )}
            </div>
          </form>
        )}

        {updates.length === 0 ? (
          <p className="text-sm text-ink/60">No updates logged yet.</p>
        ) : (
          <ul className="divide-y divide-ink/20">
            {updates.map((u) => (
              <li key={u.id} className="space-y-1 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="bg-ink/10 px-1.5 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider text-ink">
                      {TASK_UPDATE_LABEL[u.kind]}
                    </span>
                    <PersonInline username={u.author} profiles={profileMap} />
                  </div>
                  <span className="font-mono text-[0.7rem] text-ink/50">{fmtIst(u.created_at)}</span>
                </div>
                {u.body && <p className="whitespace-pre-wrap text-ink/85">{u.body}</p>}
                {u.link && (
                  <a href={u.link} target="_blank" rel="noreferrer" className="inline-block text-xs underline underline-offset-4 hover:text-clay-deep">
                    {u.link} ↗
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
