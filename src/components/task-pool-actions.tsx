"use client";

import { useActionState, useState } from "react";
import { MemberSearchSelect } from "@/components/member-search-select";
import type { TaskProfile } from "@/lib/tasks";
import {
  claimTaskAction,
  openToClaimAction,
  quickAssignAction,
  toggleInterestAction,
  type TaskActionState,
} from "@/app/(admin)/tasks/actions";

export function TaskPoolActions({
  taskId,
  canClaim,
  canShowInterest,
  hasShownInterest,
  canOpenToClaim,
  canQuickAssign,
  eligibleAssignees,
  suggestedAssignee,
  suggestedAssigneeLabel,
}: {
  taskId: number;
  canClaim: boolean;
  canShowInterest: boolean;
  hasShownInterest: boolean;
  canOpenToClaim: boolean;
  canQuickAssign: boolean;
  eligibleAssignees: TaskProfile[];
  suggestedAssignee?: string | null;
  suggestedAssigneeLabel?: string | null;
}) {
  const [claimState, claimAct, claimPending] = useActionState(claimTaskAction, { ok: false, message: null } as TaskActionState);
  const [intState, intAct, intPending] = useActionState(toggleInterestAction, { ok: false, message: null } as TaskActionState);
  const [openState, openAct, openPending] = useActionState(openToClaimAction, { ok: false, message: null } as TaskActionState);
  const [approveState, approveAct, approvePending] = useActionState(quickAssignAction, { ok: false, message: null } as TaskActionState);
  const [assignState, assignAct, assignPending] = useActionState(quickAssignAction, { ok: false, message: null } as TaskActionState);
  const [showAssign, setShowAssign] = useState(false);

  const errMsg = [claimState, intState, openState, approveState, assignState].find((s) => s.message && !s.ok)?.message ?? null;

  return (
    <div className="space-y-2 border-t border-ink/15 pt-3">
      <div className="flex flex-wrap items-center gap-2">
        {canClaim && (
          <form action={claimAct}>
            <input type="hidden" name="task_id" value={taskId} />
            <button
              type="submit"
              disabled={claimPending}
              className="h-9 bg-ink px-4 text-xs font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50"
            >
              {claimPending ? "Claiming…" : "Claim task"}
            </button>
          </form>
        )}

        {canQuickAssign && suggestedAssignee && (
          <form action={approveAct}>
            <input type="hidden" name="task_id" value={taskId} />
            <input type="hidden" name="assignee" value={suggestedAssignee} />
            <button
              type="submit"
              disabled={approvePending}
              className="h-9 bg-ink px-3.5 text-xs font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50"
            >
              {approvePending ? "Approving…" : `Approve ${suggestedAssigneeLabel || `@${suggestedAssignee}`}`}
            </button>
          </form>
        )}

        {canShowInterest && (
          <form action={intAct}>
            <input type="hidden" name="task_id" value={taskId} />
            <button
              type="submit"
              disabled={intPending}
              className={`h-9 border-2 border-ink px-3 text-xs font-medium transition-colors disabled:opacity-50 ${
                hasShownInterest ? "bg-ink text-paper hover:bg-clay-deep" : "bg-paper text-ink hover:bg-paper-raised"
              }`}
            >
              {intPending ? "Updating…" : hasShownInterest ? "Interested ✓ (withdraw)" : "Show interest"}
            </button>
          </form>
        )}

        {canOpenToClaim && (
          <form action={openAct}>
            <input type="hidden" name="task_id" value={taskId} />
            <button
              type="submit"
              disabled={openPending}
              className="h-9 border-2 border-ink bg-paper px-3 text-xs font-medium hover:bg-ink hover:text-paper disabled:opacity-50"
            >
              {openPending ? "Opening…" : "Open to claim"}
            </button>
          </form>
        )}

        {canQuickAssign && eligibleAssignees.length > 0 && (
          <button
            type="button"
            onClick={() => setShowAssign((s) => !s)}
            className="h-9 border-2 border-ink/60 px-3 text-xs hover:border-ink hover:bg-paper-raised"
          >
            {showAssign ? "Hide assign" : "Assign…"}
          </button>
        )}
      </div>

      {showAssign && canQuickAssign && (
        <form action={assignAct} className="flex flex-wrap items-end gap-2 bg-paper-raised p-3">
          <input type="hidden" name="task_id" value={taskId} />
          <div className="min-w-56 flex-1">
            <MemberSearchSelect
              name="assignee"
              label="Assign directly"
              profiles={eligibleAssignees}
              placeholder="Pick from interested / eligible members…"
            />
          </div>
          <button
            type="submit"
            disabled={assignPending}
            className="h-11 bg-ink px-4 text-xs font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50"
          >
            {assignPending ? "Assigning…" : "Assign"}
          </button>
        </form>
      )}

      {errMsg && (
        <p role="alert" className="text-xs text-clay-deep">
          {errMsg}
        </p>
      )}
    </div>
  );
}
