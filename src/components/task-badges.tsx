import {
  TASK_PRIORITY_LABEL,
  TASK_STATUS_LABEL,
  type TaskPriority,
  type TaskStatus,
} from "@/lib/tasks";

const STATUS_STYLE: Record<TaskStatus, string> = {
  open: "border-2 border-dashed border-ink bg-paper text-ink",
  in_progress: "border-2 border-ink bg-paper-raised text-ink",
  in_review: "bg-clay text-ink",
  done: "bg-ink text-paper",
  cancelled: "bg-ink/15 text-ink/70 line-through",
};

const PRIORITY_STYLE: Record<TaskPriority, string> = {
  low: "bg-ink/10 text-ink/70",
  normal: "border border-ink/30 text-ink/80",
  high: "border border-clay-deep text-clay-deep",
  urgent: "bg-clay-deep text-paper",
};

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span className={`inline-block px-2 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider ${STATUS_STYLE[status]}`}>
      {TASK_STATUS_LABEL[status]}
    </span>
  );
}

export function TaskPriorityBadge({ priority }: { priority: TaskPriority }) {
  return (
    <span className={`inline-block px-1.5 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider ${PRIORITY_STYLE[priority]}`}>
      {TASK_PRIORITY_LABEL[priority]}
    </span>
  );
}

export function OverdueBadge() {
  return (
    <span className="inline-block bg-clay-deep px-1.5 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider text-paper">
      Overdue
    </span>
  );
}
