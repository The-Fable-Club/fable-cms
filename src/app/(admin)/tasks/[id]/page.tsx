import Link from "next/link";
import { notFound } from "next/navigation";
import { OverdueBadge, TaskPriorityBadge, TaskStatusBadge } from "@/components/task-badges";
import { AddNoteForm, ReleaseTaskForm, ReviewPanel, SubmitReviewForm } from "@/components/task-detail-actions";
import { TaskForm } from "@/components/task-form";
import { requireCan } from "@/lib/auth";
import { can } from "@/lib/roles";
import {
  TASK_UPDATE_LABEL,
  allowedReviewDecisions,
  canAddTaskNote,
  canClaimTask,
  canManageTask,
  canReleaseTask,
  canSubmitForReview,
  isHistoryStatus,
  isOverdue,
  safeHttpUrl,
  shortProfileName,
} from "@/lib/tasks";
import { getTaskActor, getVisibleTaskById, listTaskEvents, listTaskProfiles } from "@/lib/tasks-db";
import { claimTaskAction, updateTaskAction } from "../actions";

export const metadata = { title: "Task details" };

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";

export default async function TaskDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string; msg?: string }>;
}) {
  const admin = await requireCan("read_tasks");
  const { id } = await params;
  const sp = await searchParams;
  const taskId = Number(id);
  if (!Number.isInteger(taskId) || taskId <= 0) notFound();

  const [actor, profiles, events, loaded] = await Promise.all([
    getTaskActor(admin.username),
    listTaskProfiles(),
    listTaskEvents(),
    getVisibleTaskById(taskId),
  ]);

  if (!loaded.task) notFound();
  const task = loaded.task;
  const updates = loaded.updates;
  const profileMap = new Map(profiles.map((p) => [p.github_username.toLowerCase(), p]));
  const event = task.event_id ? events.find((e) => e.id === task.event_id) ?? null : null;

  const immutable = isHistoryStatus(task.status);
  const overdue = isOverdue(task);
  const claimable = canClaimTask(actor, task);
  const submitable = canSubmitForReview(actor, task);
  const releasable = canReleaseTask(actor, task);
  const manageable = canManageTask(actor, task, profileMap);
  const decisions = allowedReviewDecisions(actor, task, profileMap);
  const canNote = canAddTaskNote(actor, task, profileMap);
  const isBuddy = task.buddy?.toLowerCase() === actor.username.toLowerCase() && task.assignee?.toLowerCase() !== actor.username.toLowerCase();
  const reviewLink = safeHttpUrl(task.review_url);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/tasks" className="text-sm underline underline-offset-4 hover:text-clay-deep">
          ← Back to Tasks
        </Link>
        <span className="font-mono text-xs uppercase tracking-wider text-ink/50">Task #{task.id}</span>
      </div>

      {(sp.created || sp.msg) && (
        <p role="status" className="border-2 border-ink bg-paper-raised p-3 text-sm">
          {sp.msg || "Task created."}
        </p>
      )}

      {immutable && (
        <p role="status" className="border-2 border-ink bg-ink/5 p-3 text-sm">
          This task is <strong>{task.status === "done" ? "completed" : "cancelled"}</strong> and permanently locked. It cannot be edited, reopened, or commented on.
        </p>
      )}

      <header className="space-y-4 border-2 border-ink p-5">
        <div className="flex flex-wrap items-center gap-2">
          <TaskStatusBadge status={task.status} />
          <TaskPriorityBadge priority={task.priority} />
          {overdue && <OverdueBadge />}
          <span className="font-mono text-xs uppercase tracking-wider text-ink/60">
            {task.department ?? "Club-wide"}
          </span>
        </div>

        <h1 className="text-2xl font-semibold sm:text-3xl">{task.title}</h1>

        {task.description && (
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink/85 [overflow-wrap:anywhere]">
            {task.description}
          </p>
        )}

        <dl className="grid gap-3 border-t-2 border-ink pt-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Owner (Assignee)</dt>
            <dd className="mt-0.5 font-medium">{shortProfileName(profileMap, task.assignee)}</dd>
          </div>
          <div>
            <dt className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Task Buddy</dt>
            <dd className="mt-0.5 font-medium">{task.buddy ? shortProfileName(profileMap, task.buddy) : "None"}</dd>
          </div>
          <div>
            <dt className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Due Date</dt>
            <dd className={`mt-0.5 font-medium ${overdue ? "text-clay-deep" : ""}`}>
              {task.due_date ?? "No deadline"}
            </dd>
          </div>
          <div>
            <dt className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Event</dt>
            <dd className="mt-0.5 font-medium">
              {event ? (
                can(admin.role, "edit_draft_events") ? (
                  <Link href={`/events/${event.id}`} className="underline underline-offset-4 hover:text-clay-deep">
                    {event.title}
                  </Link>
                ) : (
                  event.title
                )
              ) : (
                "None"
              )}
            </dd>
          </div>
          <div>
            <dt className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Created by</dt>
            <dd className="mt-0.5">{shortProfileName(profileMap, task.created_by)}</dd>
          </div>
          <div>
            <dt className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">
              {immutable ? "Closed" : "Created"}
            </dt>
            <dd className="mt-0.5 text-xs">
              {immutable && task.completed_at
                ? `${when(task.completed_at)} by ${shortProfileName(profileMap, task.completed_by)}`
                : when(task.created_at)}
            </dd>
          </div>
          {immutable && task.ever_assignees.length > 0 && (
            <div className="sm:col-span-2 lg:col-span-3">
              <dt className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Past assignees</dt>
              <dd className="mt-0.5 text-xs text-ink/75">
                {task.ever_assignees.map((u) => shortProfileName(profileMap, u)).join(", ")}
              </dd>
            </div>
          )}
        </dl>
      </header>

      {(task.review_note || reviewLink || task.status === "in_review") && (
        <section className="space-y-2 border-2 border-ink bg-clay/15 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-mono text-xs uppercase tracking-widest">Latest review submission</h2>
            {task.review_submitted_at && (
              <span className="text-xs text-ink/60">{when(task.review_submitted_at)}</span>
            )}
          </div>
          {task.review_note && (
            <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{task.review_note}</p>
          )}
          {reviewLink && (
            <a
              href={reviewLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block text-sm font-medium underline underline-offset-4 hover:text-clay-deep"
            >
              Open deliverable link ↗
            </a>
          )}
        </section>
      )}

      {claimable && (
        <form action={claimTaskAction} className="flex flex-wrap items-center justify-between gap-3 border-2 border-dashed border-ink p-4">
          <p className="text-sm">This open task is available to claim (first-come, first-serve).</p>
          <input type="hidden" name="task_id" value={task.id} />
          <input type="hidden" name="return_to" value={`/tasks/${task.id}`} />
          <button
            type="submit"
            className="h-10 bg-ink px-6 text-sm font-medium text-paper transition-colors hover:bg-clay-deep"
          >
            Claim task
          </button>
        </form>
      )}

      {submitable && <SubmitReviewForm taskId={task.id} />}
      {releasable && <ReleaseTaskForm taskId={task.id} />}
      {manageable && <ReviewPanel taskId={task.id} decisions={decisions} />}

      {manageable && (
        <details className="border-2 border-ink p-4">
          <summary className="cursor-pointer font-mono text-xs uppercase tracking-widest hover:text-clay-deep">
            Edit task details / reassign / change buddy
          </summary>
          <div className="mt-4">
            <TaskForm
              action={updateTaskAction.bind(null, task.id)}
              actor={actor}
              profiles={profiles}
              events={events}
              initial={task}
              submitLabel="Save changes"
            />
          </div>
        </details>
      )}

      <section className="space-y-4 border-2 border-ink p-5">
        <h2 className="font-mono text-xs uppercase tracking-widest text-ink/70">Tracker log &amp; follow-ups</h2>

        {updates.length === 0 ? (
          <p className="text-sm text-ink/60">No updates yet.</p>
        ) : (
          <ul className="divide-y divide-ink/20 border-y border-ink/20 text-sm">
            {updates.map((u) => {
              const link = safeHttpUrl(u.link);
              return (
                <li key={u.id} className="space-y-1 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                    <span>
                      <strong>{shortProfileName(profileMap, u.author)}</strong>{" "}
                      <span className="bg-ink/10 px-1.5 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider text-ink/70">
                        {TASK_UPDATE_LABEL[u.kind] ?? u.kind}
                      </span>
                    </span>
                    <span className="text-ink/50">{when(u.created_at)}</span>
                  </div>
                  {u.body && (
                    <p className="whitespace-pre-wrap text-ink/85 [overflow-wrap:anywhere]">{u.body}</p>
                  )}
                  {link && (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block text-xs underline underline-offset-4 hover:text-clay-deep"
                    >
                      {link} ↗
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {canNote && <AddNoteForm taskId={task.id} isBuddy={isBuddy} />}
      </section>
    </div>
  );
}
