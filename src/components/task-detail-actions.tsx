"use client";

import { useActionState } from "react";
import { inputCls } from "@/components/form-bits";
import type { ReviewDecision } from "@/lib/tasks";
import {
  addTaskNoteAction,
  releaseTaskAction,
  reviewTaskAction,
  submitReviewAction,
  type InlineTaskState,
} from "@/app/(admin)/tasks/actions";

function ActionFeedback({ state }: { state: InlineTaskState }) {
  if (!state.message) return null;
  return (
    <p role={state.ok ? "status" : "alert"} className={`mt-2 text-xs ${state.ok ? "text-ink/70" : "text-clay-deep"}`}>
      {state.message}
    </p>
  );
}

export function SubmitReviewForm({ taskId }: { taskId: number }) {
  const [state, action, pending] = useActionState(submitReviewAction.bind(null, taskId), {
    ok: false,
    message: null,
  });
  return (
    <form action={action} className="space-y-3 border-2 border-ink bg-paper-raised p-4">
      <h3 className="font-mono text-xs uppercase tracking-widest text-ink/70">Raise for review (PR-style)</h3>
      <label className="block">
        <span className="text-xs font-medium">Deliverable summary</span>
        <textarea
          name="note"
          required
          minLength={3}
          maxLength={1000}
          rows={3}
          placeholder="What did you finish, and how should the reviewer verify it?"
          className={`${inputCls} h-auto py-2`}
        />
      </label>
      <label className="block">
        <span className="text-xs font-medium">Deliverable link (optional: GitHub PR, Figma, Drive…)</span>
        <input
          name="link"
          type="url"
          maxLength={500}
          placeholder="https://..."
          className={inputCls}
        />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="h-10 bg-ink px-5 text-sm font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50"
      >
        {pending ? "Submitting…" : "Submit for review"}
      </button>
      <ActionFeedback state={state} />
    </form>
  );
}

export function ReleaseTaskForm({ taskId }: { taskId: number }) {
  const [state, action, pending] = useActionState(releaseTaskAction.bind(null, taskId), {
    ok: false,
    message: null,
  });
  return (
    <details className="border-2 border-dashed border-ink p-3">
      <summary className="cursor-pointer text-sm font-medium hover:text-clay-deep">
        Can&rsquo;t finish? Self-release back to Open Pool
      </summary>
      <form action={action} className="mt-3 space-y-3">
        <label className="block">
          <span className="text-xs font-medium">Short reason (required)</span>
          <input
            name="note"
            required
            minLength={3}
            maxLength={500}
            placeholder="e.g. Exam clash this week, freeing it up"
            className={inputCls}
          />
        </label>
        <button
          type="submit"
          disabled={pending}
          className="h-9 border-2 border-ink px-4 text-sm font-medium hover:bg-ink hover:text-paper disabled:opacity-50"
        >
          {pending ? "Releasing…" : "Release to open"}
        </button>
        <ActionFeedback state={state} />
      </form>
    </details>
  );
}

export function ReviewPanel({
  taskId,
  decisions,
}: {
  taskId: number;
  decisions: ReviewDecision[];
}) {
  const [approveState, approveAction, approvePending] = useActionState(
    reviewTaskAction.bind(null, taskId, "approve"),
    { ok: false, message: null },
  );
  const [changesState, changesAction, changesPending] = useActionState(
    reviewTaskAction.bind(null, taskId, "request_changes"),
    { ok: false, message: null },
  );
  const [unassignState, unassignAction, unassignPending] = useActionState(
    reviewTaskAction.bind(null, taskId, "unassign"),
    { ok: false, message: null },
  );
  const [cancelState, cancelAction, cancelPending] = useActionState(
    reviewTaskAction.bind(null, taskId, "cancel"),
    { ok: false, message: null },
  );

  if (decisions.length === 0) return null;

  return (
    <section className="space-y-4 border-2 border-ink p-4">
      <h3 className="font-mono text-xs uppercase tracking-widest text-ink/70">Reviewer / Lead controls</h3>

      <div className="grid gap-4 md:grid-cols-2">
        {decisions.includes("approve") && (
          <form action={approveAction} className="space-y-2 border-2 border-ink p-3">
            <p className="text-sm font-semibold">Approve &amp; close</p>
            <p className="text-xs text-ink/60">Permanently locks this task as Done (cannot be reopened or edited later).</p>
            <input name="note" maxLength={500} placeholder="Optional closing note" className={inputCls} />
            <button
              type="submit"
              disabled={approvePending}
              className="h-9 bg-ink px-4 text-sm font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50"
            >
              {approvePending ? "Closing…" : "Approve & close"}
            </button>
            <ActionFeedback state={approveState} />
          </form>
        )}

        {decisions.includes("request_changes") && (
          <form action={changesAction} className="space-y-2 border-2 border-ink p-3">
            <p className="text-sm font-semibold">Request changes</p>
            <p className="text-xs text-ink/60">Sends back to In progress with the same assignee.</p>
            <input name="note" required minLength={3} maxLength={500} placeholder="What needs changing?" className={inputCls} />
            <button
              type="submit"
              disabled={changesPending}
              className="h-9 border-2 border-ink px-4 text-sm font-medium hover:bg-clay disabled:opacity-50"
            >
              {changesPending ? "Sending back…" : "Request changes"}
            </button>
            <ActionFeedback state={changesState} />
          </form>
        )}

        {decisions.includes("unassign") && (
          <form action={unassignAction} className="space-y-2 border-2 border-dashed border-ink p-3">
            <p className="text-sm font-semibold">Un-assign → Open</p>
            <p className="text-xs text-ink/60">Returns task to the Open Pool. Current assignee stays in History.</p>
            <input name="note" maxLength={500} placeholder="Optional reason" className={inputCls} />
            <button
              type="submit"
              disabled={unassignPending}
              className="h-9 border-2 border-ink px-4 text-sm font-medium hover:bg-ink hover:text-paper disabled:opacity-50"
            >
              {unassignPending ? "Un-assigning…" : "Un-assign"}
            </button>
            <ActionFeedback state={unassignState} />
          </form>
        )}

        {decisions.includes("cancel") && (
          <form action={cancelAction} className="space-y-2 border-2 border-clay-deep p-3">
            <p className="text-sm font-semibold text-clay-deep">Cancel task</p>
            <p className="text-xs text-ink/60">Seals this task as Cancelled in History.</p>
            <input name="note" maxLength={500} placeholder="Optional reason" className={inputCls} />
            <button
              type="submit"
              disabled={cancelPending}
              className="h-9 bg-clay-deep px-4 text-sm font-medium text-paper hover:bg-ink disabled:opacity-50"
            >
              {cancelPending ? "Cancelling…" : "Cancel task"}
            </button>
            <ActionFeedback state={cancelState} />
          </form>
        )}
      </div>
    </section>
  );
}

export function AddNoteForm({ taskId, isBuddy }: { taskId: number; isBuddy: boolean }) {
  const [state, action, pending] = useActionState(addTaskNoteAction.bind(null, taskId), {
    ok: false,
    message: null,
  });
  return (
    <form action={action} className="space-y-3 border-t-2 border-ink pt-4">
      <p className="font-mono text-xs uppercase tracking-widest text-ink/60">
        {isBuddy ? "Add short follow-up (buddy)" : "Add short note / context"}
      </p>
      <textarea
        name="body"
        required
        maxLength={500}
        rows={2}
        placeholder={isBuddy ? "e.g. Checked in — waiting on final assets." : "Short status update or deliverable note (max 500 chars)"}
        className={`${inputCls} h-auto py-2`}
      />
      <div className="flex flex-wrap items-end gap-3">
        <label className="block min-w-60 flex-1">
          <span className="text-xs text-ink/60">Optional link (https://…)</span>
          <input name="link" type="url" maxLength={500} placeholder="https://..." className={inputCls} />
        </label>
        <button
          type="submit"
          disabled={pending}
          className="h-11 bg-ink px-5 text-sm font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50"
        >
          {pending ? "Posting…" : isBuddy ? "Post follow-up" : "Post note"}
        </button>
      </div>
      <ActionFeedback state={state} />
    </form>
  );
}
