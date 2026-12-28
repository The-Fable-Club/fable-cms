"use client";

import { memo, useCallback, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EventSearchSelect } from "@/components/event-search-select";
import { MemberSearchSelect } from "@/components/member-search-select";
import {
  applyDraftRowPatch,
  buildExistingTaskIndex,
  buildTaskImportLlmPrompt,
  MAX_IMPORT_ROWS,
  MAX_JSON_PASTE_BYTES,
  skippedRowsToJson,
  validateImportRows,
  type CreatedImportRecord,
  type DraftImportRow,
  type DraftRowPatch,
  type SkippedImportRecord,
  type ValidatedImportRow,
} from "@/lib/task-import";
import {
  assignableProfilesFor,
  DEPARTMENTS,
  eventTasksHref,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABEL,
  type Department,
  type TaskActor,
  type TaskEventSummary,
  type TaskPriority,
  type TaskProfile,
  type TaskRow,
} from "@/lib/tasks";
import { commitTaskImportAction, parseTaskJsonImportAction } from "@/app/(admin)/tasks/import/actions";

type ViewFilter = "all" | "ready" | "verify" | "skip";

const KEEP_SENTINEL = "__keep__";

type RowProps = {
  validated: ValidatedImportRow;
  selected: boolean;
  actor: TaskActor;
  profiles: TaskProfile[];
  selectableEvents: TaskEventSummary[];
  canPickGeneral: boolean;
  onToggleSelect: (rowNumber: number) => void;
  onPatch: (rowNumber: number, patch: DraftRowPatch) => void;
};

const ImportTaskCard = memo(
  function ImportTaskCard({
    validated,
    selected,
    actor,
    profiles,
    selectableEvents,
    canPickGeneral,
    onToggleSelect,
    onPatch,
  }: RowProps) {
    const {
      row,
      valid,
      errors,
      warnings,
      infoNotes,
      effectiveAssignee,
      suggestedAssignee,
      effectiveClaimable,
      canToggleClaimable,
    } = validated;

    const eligibleAssignees = useMemo(
      () => assignableProfilesFor(actor, row.event_id, profiles, row.department),
      [actor, row.event_id, profiles, row.department],
    );

    const statusBadge = !row.included
      ? { label: "Skipped", cls: "border border-ink/35 bg-paper text-ink/60" }
      : errors.length > 0
        ? { label: "Will skip", cls: "bg-clay-deep text-paper" }
        : warnings.length > 0
          ? { label: "Verify", cls: "border-2 border-ink bg-paper-raised text-ink" }
          : { label: "Ready", cls: "bg-ink text-paper" };

    const outcomeNote = !row.included
      ? null
      : errors.length > 0
        ? null
        : effectiveAssignee
          ? `Direct assign (@${effectiveAssignee})`
          : suggestedAssignee
            ? `Triage suggestion · Will suggest @${suggestedAssignee} to ${row.department ?? "department"} Lead for triage`
            : row.department === null
              ? "Open pool · any member can claim"
              : effectiveClaimable
                ? `Open to claim · ${row.department} members can claim`
                : `Dept triage · awaits ${row.department} Lead review`;

    const rawHints: string[] = [];
    if (row.resolutions.title.status === "invalid" && row.raw.title) {
      rawHints.push(`Original title: "${row.raw.title}"`);
    }
    if ((row.resolutions.event.status === "invalid" || row.resolutions.event.status === "ambiguous") && row.raw.event) {
      rawHints.push(`Original event: "${row.raw.event}"`);
    }
    if (row.resolutions.department.status === "invalid" && row.raw.department) {
      rawHints.push(`Original dept: "${row.raw.department}"`);
    }
    if ((row.resolutions.assignee.status === "invalid" || row.resolutions.assignee.status === "ambiguous") && row.raw.assignee) {
      rawHints.push(`Original assignee: "${row.raw.assignee}"`);
    }
    if ((row.resolutions.buddy.status === "invalid" || row.resolutions.buddy.status === "ambiguous") && row.raw.buddy) {
      rawHints.push(`Original buddy: "${row.raw.buddy}"`);
    }
    if (row.resolutions.priority.status === "invalid" && row.raw.priority) {
      rawHints.push(`Original priority: "${row.raw.priority}"`);
    }
    if (row.resolutions.due_date.status === "invalid" && row.raw.due_date) {
      rawHints.push(`Original due date: "${row.raw.due_date}"`);
    }

    const filteredInfoNotes = infoNotes.filter(
      (n) => !n.startsWith("Will suggest @"),
    );

    const cardBorder = !row.included
      ? "border-ink/35 bg-paper-raised/50 opacity-75"
      : errors.length > 0
        ? "border-clay-deep bg-paper"
        : warnings.length > 0
          ? "border-ink bg-paper-raised/35"
          : "border-ink bg-paper";

    return (
      <li className={`relative space-y-3 border-2 p-4 transition-colors focus-within:z-20 ${cardBorder}`}>
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/15 pb-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-xs uppercase tracking-wider">
              <input
                type="checkbox"
                checked={selected}
                onChange={() => onToggleSelect(row.rowNumber)}
                className="size-4 accent-[var(--color-clay-deep)]"
                aria-label={`Select task ${row.rowNumber}`}
              />
              <span className="text-ink/70">Task #{row.rowNumber}</span>
            </label>
            <span className={`whitespace-nowrap px-2 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider ${statusBadge.cls}`}>
              {statusBadge.label}
            </span>
          </div>

          <button
            type="button"
            onClick={() => onPatch(row.rowNumber, { included: !row.included })}
            className={`h-8 border px-3 text-xs font-medium transition-colors ${
              row.included
                ? "border-ink/45 bg-paper text-ink hover:border-clay-deep hover:text-clay-deep"
                : "border-ink bg-ink text-paper hover:bg-clay-deep"
            }`}
          >
            {row.included ? "Skip task" : "Restore task"}
          </button>
        </div>

        {/* 2-Column Field Grid — every field has Label then Field */}
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
          <div className="min-w-0 md:col-span-2">
            <label
              htmlFor={`row_title_${row.rowNumber}`}
              className="block font-mono text-[0.65rem] uppercase tracking-widest leading-4 text-ink/60"
            >
              Title
            </label>
            <div className="mt-1">
              <input
                id={`row_title_${row.rowNumber}`}
                type="text"
                value={row.title}
                onChange={(e) => onPatch(row.rowNumber, { title: e.target.value })}
                placeholder="Task title (3–160 chars)"
                className={`h-9 w-full border-2 bg-paper px-2.5 text-sm font-medium outline-none focus:border-clay-deep ${
                  row.resolutions.title.status === "invalid" ? "border-clay-deep text-clay-deep" : "border-ink"
                }`}
              />
            </div>
          </div>

          <div className="min-w-0 md:col-span-2">
            <label
              htmlFor={`row_desc_${row.rowNumber}`}
              className="block font-mono text-[0.65rem] uppercase tracking-widest leading-4 text-ink/60"
            >
              Description
            </label>
            <div className="mt-1">
              <textarea
                id={`row_desc_${row.rowNumber}`}
                rows={2}
                value={row.description}
                maxLength={4000}
                onChange={(e) => onPatch(row.rowNumber, { description: e.target.value })}
                placeholder="Optional scope, links, or deliverable context…"
                className="w-full resize-y border-2 border-ink bg-paper px-2.5 py-1.5 text-xs outline-none focus:border-clay-deep"
              />
            </div>
          </div>

          <div className="min-w-0">
            <span className="block font-mono text-[0.65rem] uppercase tracking-widest leading-4 text-ink/60">
              Event
            </span>
            <div className="mt-1">
              <EventSearchSelect
                name={`row_event_${row.rowNumber}`}
                events={selectableEvents}
                value={row.event_id !== null ? String(row.event_id) : ""}
                allowGeneral={canPickGeneral}
                compact
                onValueChange={(val) => onPatch(row.rowNumber, { event_id: val ? Number(val) : null })}
              />
            </div>
          </div>

          <div className="min-w-0">
            <label
              htmlFor={`row_dept_${row.rowNumber}`}
              className="block font-mono text-[0.65rem] uppercase tracking-widest leading-4 text-ink/60"
            >
              Department
            </label>
            <div className="mt-1">
              <select
                id={`row_dept_${row.rowNumber}`}
                value={row.department ?? ""}
                onChange={(e) =>
                  onPatch(row.rowNumber, {
                    department: e.target.value ? (e.target.value as Department) : null,
                  })
                }
                className={`h-9 w-full border-2 bg-paper px-2.5 text-xs outline-none focus:border-clay-deep ${
                  row.resolutions.department.status === "invalid" ? "border-clay-deep text-clay-deep" : "border-ink"
                }`}
              >
                <option value="">Club-wide (any department)</option>
                {DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="min-w-0">
            <span className="block font-mono text-[0.65rem] uppercase tracking-widest leading-4 text-ink/60">
              Assignee
            </span>
            <div className="mt-1">
              <MemberSearchSelect
                name={`row_assignee_${row.rowNumber}`}
                profiles={eligibleAssignees}
                value={row.assignee ?? ""}
                emptyLabel={row.department ? `Unassigned (${row.department} triage)` : "Unassigned (open pool)"}
                placeholder={row.department ? `Search ${row.department}…` : "Search anyone…"}
                disabled={eligibleAssignees.length === 0}
                compact
                onValueChange={(val) => onPatch(row.rowNumber, { assignee: val || null })}
              />
            </div>
          </div>

          <div className="min-w-0">
            <span className="block font-mono text-[0.65rem] uppercase tracking-widest leading-4 text-ink/60">
              Task buddy
            </span>
            <div className="mt-1">
              <MemberSearchSelect
                name={`row_buddy_${row.rowNumber}`}
                profiles={profiles}
                value={row.buddy ?? ""}
                emptyLabel="No buddy"
                placeholder="Search any member…"
                compact
                onValueChange={(val) => onPatch(row.rowNumber, { buddy: val || null })}
              />
            </div>
          </div>

          <div className="min-w-0">
            <label
              htmlFor={`row_priority_${row.rowNumber}`}
              className="block font-mono text-[0.65rem] uppercase tracking-widest leading-4 text-ink/60"
            >
              Priority
            </label>
            <div className="mt-1">
              <select
                id={`row_priority_${row.rowNumber}`}
                value={row.priority}
                onChange={(e) => onPatch(row.rowNumber, { priority: e.target.value as TaskPriority })}
                className={`h-9 w-full border-2 bg-paper px-2.5 text-xs outline-none focus:border-clay-deep ${
                  row.resolutions.priority.status === "invalid" ? "border-clay-deep text-clay-deep" : "border-ink"
                }`}
              >
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {TASK_PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="min-w-0">
            <label
              htmlFor={`row_due_${row.rowNumber}`}
              className="block font-mono text-[0.65rem] uppercase tracking-widest leading-4 text-ink/60"
            >
              Due date
            </label>
            <div className="mt-1">
              <input
                id={`row_due_${row.rowNumber}`}
                type="date"
                value={row.due_date ?? ""}
                onChange={(e) => onPatch(row.rowNumber, { due_date: e.target.value || null })}
                className={`h-9 w-full border-2 bg-paper px-2.5 text-xs outline-none focus:border-clay-deep ${
                  row.resolutions.due_date.status === "invalid" ? "border-clay-deep text-clay-deep" : "border-ink"
                }`}
              />
            </div>
          </div>
        </div>

        {canToggleClaimable && (
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={row.is_claimable ?? true}
              onChange={(e) => onPatch(row.rowNumber, { is_claimable: e.target.checked })}
              className="size-4 accent-[var(--color-clay-deep)]"
            />
            <span>Open immediately for {row.department} members to claim (untick for triage)</span>
          </label>
        )}

        {/* Full-width Left-Aligned Bottom Notes & Diagnostics */}
        <div className="space-y-1 border-t border-ink/15 pt-2.5 text-left text-xs">
          {!row.included && (
            <p className="text-ink/70">Excluded manually — will be included in skipped rows JSON report.</p>
          )}
          {errors.map((err, i) => (
            <p key={i} className="font-medium text-clay-deep">
              {valid ? "" : "Will skip: "}
              {err}
            </p>
          ))}
          {warnings.map((w, i) => (
            <p key={i} className="text-ink">
              <strong>Verify:</strong> {w}
            </p>
          ))}
          {outcomeNote && <p className="text-ink/80">{outcomeNote}</p>}
          {rawHints.length > 0 && <p className="text-[0.72rem] text-clay-deep">{rawHints.join(" · ")}</p>}
          {row.resolutions.assignee.candidates && row.resolutions.assignee.candidates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <span className="text-ink/65">Pick assignee:</span>
              {row.resolutions.assignee.candidates.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => onPatch(row.rowNumber, { assignee: c.value })}
                  className="border border-ink bg-paper-raised px-2 py-0.5 text-[0.7rem] hover:bg-ink hover:text-paper"
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
          {row.resolutions.buddy.candidates && row.resolutions.buddy.candidates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <span className="text-ink/65">Pick buddy:</span>
              {row.resolutions.buddy.candidates.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => onPatch(row.rowNumber, { buddy: c.value })}
                  className="border border-ink bg-paper-raised px-2 py-0.5 text-[0.7rem] hover:bg-ink hover:text-paper"
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
          {filteredInfoNotes.length > 0 && (
            <p className="text-[0.7rem] text-ink/60">{filteredInfoNotes.join(" · ")}</p>
          )}
        </div>
      </li>
    );
  },
  (prev, next) =>
    prev.selected === next.selected &&
    prev.validated.row === next.validated.row &&
    prev.validated.valid === next.validated.valid &&
    prev.validated.skipReason === next.validated.skipReason &&
    prev.validated.duplicateMessage === next.validated.duplicateMessage &&
    prev.validated.effectiveAssignee === next.validated.effectiveAssignee &&
    prev.validated.suggestedAssignee === next.validated.suggestedAssignee &&
    prev.validated.effectiveClaimable === next.validated.effectiveClaimable &&
    prev.validated.canToggleClaimable === next.validated.canToggleClaimable &&
    prev.validated.warnings.join("\0") === next.validated.warnings.join("\0") &&
    prev.validated.infoNotes.join("\0") === next.validated.infoNotes.join("\0") &&
    prev.profiles === next.profiles &&
    prev.selectableEvents === next.selectableEvents,
);

export function TaskImportWorkspace({
  actor,
  profiles,
  events,
  selectableEvents,
  canPickGeneral,
  initialDefaultEventId,
  existingTasks,
}: {
  actor: TaskActor;
  profiles: TaskProfile[];
  events: TaskEventSummary[];
  selectableEvents: TaskEventSummary[];
  canPickGeneral: boolean;
  initialDefaultEventId: number | null;
  existingTasks: TaskRow[];
}) {
  const router = useRouter();

  const [knownTasks, setKnownTasks] = useState<TaskRow[]>(existingTasks);
  const [jsonText, setJsonText] = useState("");
  const [showLlmPrompt, setShowLlmPrompt] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [promptCopyError, setPromptCopyError] = useState(false);

  const [copiedSkipped, setCopiedSkipped] = useState(false);
  const [showSkippedJsonFallback, setShowSkippedJsonFallback] = useState(false);

  const [parseError, setParseError] = useState<string | null>(null);
  const [parseMeta, setParseMeta] = useState<{
    blockCount: number;
    warnings: string[];
    skippedBlankOrSummaryCount: number;
  } | null>(null);
  const [draftRows, setDraftRows] = useState<DraftImportRow[] | null>(null);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [viewFilter, setViewFilter] = useState<ViewFilter>("all");

  // Unified bulk editor controls (start in "keep existing")
  const [bulkEvent, setBulkEvent] = useState<string>(KEEP_SENTINEL);
  const [bulkDept, setBulkDept] = useState<string>(KEEP_SENTINEL);
  const [bulkClearMismatch, setBulkClearMismatch] = useState(true);
  const [bulkAssignee, setBulkAssignee] = useState<string>(KEEP_SENTINEL);
  const [bulkBuddy, setBulkBuddy] = useState<string>(KEEP_SENTINEL);
  const [bulkPriority, setBulkPriority] = useState<string>(KEEP_SENTINEL);
  const [bulkDueDate, setBulkDueDate] = useState<string>("");
  const [bulkClearDueDate, setBulkClearDueDate] = useState(false);
  const [bulkInclude, setBulkInclude] = useState<string>(KEEP_SENTINEL);
  const [bulkAppliedMsg, setBulkAppliedMsg] = useState<string | null>(null);

  const [commitResult, setCommitResult] = useState<{
    message: string;
    created: CreatedImportRecord[];
    skipped: SkippedImportRecord[];
  } | null>(null);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [parsePending, startParseTransition] = useTransition();
  const [commitPending, startCommitTransition] = useTransition();

  const profileMap = useMemo(
    () => new Map(profiles.map((p) => [p.github_username.toLowerCase(), p])),
    [profiles],
  );
  const existingIndex = useMemo(() => buildExistingTaskIndex(knownTasks), [knownTasks]);

  const validatedRows = useMemo(
    () =>
      draftRows
        ? validateImportRows(draftRows, { actor, profiles, events, existingIndex })
        : [],
    [draftRows, actor, profiles, events, existingIndex],
  );

  // Strictly disjoint 3-way partition: ready + verify + willSkip === total
  const counts = useMemo(() => {
    let ready = 0;
    let verify = 0;
    let willSkip = 0;
    for (const v of validatedRows) {
      if (!v.canImport) {
        willSkip++;
      } else if (v.warnings.length > 0) {
        verify++;
      } else {
        ready++;
      }
    }
    return {
      total: validatedRows.length,
      ready,
      verify,
      willSkip,
      importable: ready + verify,
    };
  }, [validatedRows]);

  const filteredValidated = useMemo(() => {
    switch (viewFilter) {
      case "ready":
        return validatedRows.filter((v) => v.canImport && v.warnings.length === 0);
      case "verify":
        return validatedRows.filter((v) => v.canImport && v.warnings.length > 0);
      case "skip":
        return validatedRows.filter((v) => !v.canImport);
      default:
        return validatedRows;
    }
  }, [validatedRows, viewFilter]);

  const llmPrompt = useMemo(
    () =>
      buildTaskImportLlmPrompt({
        events: selectableEvents,
        profiles,
        defaultEventId: canPickGeneral ? null : initialDefaultEventId,
        canUseGeneral: canPickGeneral,
      }),
    [selectableEvents, profiles, canPickGeneral, initialDefaultEventId],
  );

  const skippedJsonText = useMemo(
    () => (commitResult && commitResult.skipped.length > 0 ? skippedRowsToJson(commitResult.skipped) : ""),
    [commitResult],
  );

  const bulkCommonDept = useMemo(() => {
    if (bulkDept !== KEEP_SENTINEL) {
      return bulkDept ? (bulkDept as Department) : null;
    }
    if (!draftRows || selectedRows.size === 0) return null;
    const depts = new Set<Department | null>();
    for (const r of draftRows) {
      if (selectedRows.has(r.rowNumber)) depts.add(r.department);
    }
    return depts.size === 1 ? [...depts][0] : null;
  }, [bulkDept, draftRows, selectedRows]);

  const bulkEligibleAssignees = useMemo(
    () =>
      bulkCommonDept !== null
        ? assignableProfilesFor(actor, null, profiles, bulkCommonDept)
        : profiles,
    [actor, profiles, bulkCommonDept],
  );

  const hasBulkChanges =
    bulkEvent !== KEEP_SENTINEL ||
    bulkDept !== KEEP_SENTINEL ||
    bulkAssignee !== KEEP_SENTINEL ||
    bulkBuddy !== KEEP_SENTINEL ||
    bulkPriority !== KEEP_SENTINEL ||
    bulkDueDate !== "" ||
    bulkClearDueDate ||
    bulkInclude !== KEEP_SENTINEL;

  function resetBulkControls() {
    setBulkEvent(KEEP_SENTINEL);
    setBulkDept(KEEP_SENTINEL);
    setBulkAssignee(KEEP_SENTINEL);
    setBulkBuddy(KEEP_SENTINEL);
    setBulkPriority(KEEP_SENTINEL);
    setBulkDueDate("");
    setBulkClearDueDate(false);
    setBulkInclude(KEEP_SENTINEL);
    setBulkAppliedMsg(null);
  }

  const handleToggleSelect = useCallback((rowNumber: number) => {
    setSelectedRows((prev) => {
      const next = new Set(prev);
      if (next.has(rowNumber)) next.delete(rowNumber);
      else next.add(rowNumber);
      return next;
    });
  }, []);

  const handlePatchRow = useCallback((rowNumber: number, patch: DraftRowPatch) => {
    setDraftRows((prev) =>
      prev ? prev.map((r) => (r.rowNumber === rowNumber ? applyDraftRowPatch(r, patch) : r)) : prev,
    );
  }, []);

  function handleApplyBulk() {
    if (!draftRows || selectedRows.size === 0 || !hasBulkChanges) return;
    const count = selectedRows.size;

    setDraftRows((prev) =>
      prev
        ? prev.map((row) => {
            if (!selectedRows.has(row.rowNumber)) return row;
            const patch: DraftRowPatch = {};

            if (bulkEvent !== KEEP_SENTINEL) {
              patch.event_id = bulkEvent ? Number(bulkEvent) : null;
            }
            if (bulkDept !== KEEP_SENTINEL) {
              const nextDept = bulkDept ? (bulkDept as Department) : null;
              patch.department = nextDept;
              if (bulkAssignee === KEEP_SENTINEL && bulkClearMismatch && nextDept && row.assignee) {
                const p = profileMap.get(row.assignee.toLowerCase());
                if (!p || p.department !== nextDept) {
                  patch.assignee = null;
                }
              }
            }
            if (bulkAssignee !== KEEP_SENTINEL) {
              patch.assignee = bulkAssignee || null;
            }
            if (bulkBuddy !== KEEP_SENTINEL) {
              patch.buddy = bulkBuddy || null;
            }
            if (bulkPriority !== KEEP_SENTINEL) {
              patch.priority = bulkPriority as TaskPriority;
            }
            if (bulkClearDueDate) {
              patch.due_date = null;
            } else if (bulkDueDate !== "") {
              patch.due_date = bulkDueDate;
            }
            if (bulkInclude !== KEEP_SENTINEL) {
              patch.included = bulkInclude === "include";
            }

            return applyDraftRowPatch(row, patch);
          })
        : prev,
    );

    setBulkAppliedMsg(`Applied to ${count} task${count === 1 ? "" : "s"}`);
    setTimeout(() => setBulkAppliedMsg(null), 2000);
  }

  function handleParseSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setParseError(null);
    setCommitError(null);

    if (!jsonText.trim()) {
      setParseError("Please paste the JSON generated by your LLM first.");
      return;
    }

    const byteLen = new TextEncoder().encode(jsonText).byteLength;
    if (byteLen > MAX_JSON_PASTE_BYTES) {
      setParseError(
        `Pasted text is ${(byteLen / 1_000_000).toFixed(2)} MB — max allowed paste size is ${(MAX_JSON_PASTE_BYTES / 1_000_000).toFixed(1)} MB.`,
      );
      return;
    }

    const fd = new FormData();
    fd.set("json_text", jsonText);
    if (!canPickGeneral && initialDefaultEventId !== null) {
      fd.set("default_event_id", String(initialDefaultEventId));
    }

    startParseTransition(async () => {
      const res = await parseTaskJsonImportAction({ ok: false, message: null }, fd);
      if (!res.ok || !res.rows) {
        setParseError(res.message || "Could not parse JSON.");
        return;
      }
      setDraftRows(res.rows);
      setParseMeta({
        blockCount: res.blockCount ?? 1,
        warnings: res.warnings ?? [],
        skippedBlankOrSummaryCount: res.skippedBlankOrSummaryCount ?? 0,
      });
      setSelectedRows(new Set());
      setViewFilter("all");
      resetBulkControls();
      setCommitResult(null);
      setCopiedSkipped(false);
      setShowSkippedJsonFallback(false);
    });
  }

  function handleCommit() {
    if (!draftRows || counts.importable === 0) return;
    setCommitError(null);
    startCommitTransition(async () => {
      const res = await commitTaskImportAction(draftRows);
      if (!res.ok) {
        setCommitError(res.message || "Could not commit tasks.");
        return;
      }
      const created = res.created ?? [];
      const skipped = res.skipped ?? [];
      if (created.length > 0) {
        setKnownTasks((prev) => [...created.map((c) => c.task), ...prev]);
        router.refresh();
      }
      setDraftRows(null);
      setParseMeta(null);
      setSelectedRows(new Set());
      resetBulkControls();
      setJsonText("");
      setCommitResult({
        message: res.message ?? `Imported ${created.length} task(s).`,
        created,
        skipped,
      });
      setCopiedSkipped(false);
      setShowSkippedJsonFallback(false);
    });
  }

  async function handleCopySkippedJson() {
    if (!skippedJsonText) return;
    try {
      await navigator.clipboard.writeText(skippedJsonText);
      setCopiedSkipped(true);
      setTimeout(() => setCopiedSkipped(false), 2000);
    } catch {
      setCopiedSkipped(false);
      setShowSkippedJsonFallback(true);
    }
  }

  async function handleCopyPrompt() {
    setPromptCopyError(false);
    try {
      await navigator.clipboard.writeText(llmPrompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      setCopiedPrompt(false);
      setPromptCopyError(true);
    }
  }

  const returnHref = useMemo(() => {
    if (!commitResult || commitResult.created.length === 0) return "/tasks";
    const eventIds = new Set(commitResult.created.map((c) => c.task.event_id));
    if (eventIds.size === 1) {
      const onlyId = [...eventIds][0];
      if (onlyId !== null) return eventTasksHref(actor, onlyId);
    }
    return "/tasks";
  }, [commitResult, actor]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <Link href="/tasks" className="text-sm underline underline-offset-4 hover:text-clay-deep">
            ← Back to Tasks
          </Link>
          <h1 className="mt-2 text-3xl font-semibold">Import Tasks</h1>
          <p className="mt-1 text-sm text-ink/70">
            Copy the LLM prompt, paste the generated JSON below, cross-check and assign tasks, and import valid rows.
          </p>
        </div>
      </div>

      {/* Phase 3: Final Report */}
      {commitResult && (
        <section className="space-y-5 border-2 border-ink bg-paper p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink pb-3">
            <div>
              <h2 className="text-xl font-semibold">{commitResult.message}</h2>
              <p className="mt-1 text-xs text-ink/70">
                Created: <strong>{commitResult.created.length}</strong> · Assigned:{" "}
                <strong>{commitResult.created.filter((c) => c.task.assignee !== null).length}</strong> · Triage:{" "}
                <strong>{commitResult.created.filter((c) => c.task.status === "open" && !c.task.is_claimable).length}</strong> · Open pool:{" "}
                <strong>{commitResult.created.filter((c) => c.task.status === "open" && c.task.is_claimable).length}</strong> · Skipped:{" "}
                <strong>{commitResult.skipped.length}</strong>
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                href={returnHref}
                className="inline-flex h-10 items-center bg-ink px-4 text-xs font-medium text-paper hover:bg-clay-deep"
              >
                Open Tasks workspace →
              </Link>
              <button
                type="button"
                onClick={() => setCommitResult(null)}
                className="h-10 border-2 border-ink px-4 text-xs font-medium hover:bg-paper-raised"
              >
                Import another batch
              </button>
            </div>
          </div>

          {commitResult.created.length > 0 && (
            <div className="space-y-2">
              <h3 className="font-mono text-xs uppercase tracking-widest text-ink/70">
                Created tasks ({commitResult.created.length})
              </h3>
              <ul className="divide-y divide-ink/15 border-2 border-ink">
                {commitResult.created.map(({ row_number, task }) => {
                  const person = task.assignee
                    ? profileMap.get(task.assignee)?.display_name || `@${task.assignee}`
                    : task.suggested_assignee
                      ? `Suggested: ${profileMap.get(task.suggested_assignee)?.display_name || `@${task.suggested_assignee}`}`
                      : task.is_claimable
                        ? "Open pool"
                        : "Dept triage";
                  return (
                    <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <span className="mr-2 font-mono text-xs text-ink/50">#{row_number}</span>
                        <Link href={`/tasks/${task.id}`} className="font-medium underline underline-offset-4 hover:text-clay-deep">
                          #{task.id} {task.title}
                        </Link>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink/75">
                        <span className="bg-ink/10 px-1.5 py-0.5">{task.department ?? "Club-wide"}</span>
                        <span>{person}</span>
                        {task.due_date && <span className="font-mono text-[0.7rem]">{task.due_date}</span>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {commitResult.skipped.length > 0 && (
            <div className="space-y-3 border-t-2 border-ink/20 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-mono text-xs uppercase tracking-widest text-clay-deep">
                  Skipped records ({commitResult.skipped.length})
                </h3>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleCopySkippedJson}
                    className="h-9 border-2 border-ink bg-paper px-3 text-xs font-medium hover:bg-ink hover:text-paper"
                  >
                    {copiedSkipped ? "Copied JSON ✓" : "Copy skipped rows (JSON)"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSkippedJsonFallback((s) => !s)}
                    className="h-9 border border-ink/50 bg-paper px-3 text-xs hover:border-ink"
                  >
                    {showSkippedJsonFallback ? "Hide JSON" : "View JSON"}
                  </button>
                </div>
              </div>

              {showSkippedJsonFallback && (
                <textarea
                  readOnly
                  rows={8}
                  value={skippedJsonText}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="Skipped rows JSON"
                  className="w-full border-2 border-ink bg-paper p-3 font-mono text-xs"
                />
              )}

              <ul className="divide-y divide-clay-deep/25 border-2 border-clay-deep bg-paper-raised">
                {commitResult.skipped.map((s, idx) => (
                  <li key={`${s.row_number}-${idx}`} className="space-y-1 px-3 py-2.5 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-ink/60">Task #{s.row_number}</span>
                      <span className="bg-clay-deep/15 px-1.5 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider text-clay-deep">
                        {s.stage}
                      </span>
                      <span className="font-medium text-ink">{s.title || "(No title)"}</span>
                    </div>
                    <p className="text-xs text-clay-deep">{s.reason}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Phase 1: JSON Paste & LLM Prompt Helper */}
      {!draftRows && (
        <section className="space-y-5 border-2 border-ink bg-paper p-5">
          <form onSubmit={handleParseSubmit} className="space-y-4">
            <label className="block">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-mono text-xs uppercase tracking-widest text-ink/60">
                  Paste task JSON (max {MAX_IMPORT_ROWS} tasks per paste)
                </span>
                {jsonText && (
                  <button
                    type="button"
                    onClick={() => {
                      setJsonText("");
                      setParseError(null);
                    }}
                    className="text-xs underline underline-offset-4 hover:text-clay-deep"
                  >
                    Clear
                  </button>
                )}
              </div>
              <textarea
                name="json_text"
                rows={12}
                value={jsonText}
                onChange={(e) => {
                  setJsonText(e.target.value);
                  if (parseError) setParseError(null);
                }}
                disabled={parsePending}
                placeholder={'{\n  "tasks": [\n    {\n      "title": "Confirm judges for Jan 8",\n      "department": "Operations",\n      "assignee": "@rakshithshakkthi",\n      "priority": "urgent",\n      "due_date": "2027-01-04"\n    }\n  ]\n}'}
                className="mt-1 w-full border-2 border-ink bg-paper p-3 font-mono text-xs outline-none focus:border-clay-deep disabled:opacity-50"
              />
            </label>

            {parseError && (
              <p role="alert" className="border-2 border-clay-deep bg-paper-raised p-3 text-sm text-clay-deep">
                {parseError}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={parsePending}
                className="h-11 bg-ink px-6 text-sm font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50"
              >
                {parsePending ? "Parsing & validating…" : "Parse & cross-check JSON"}
              </button>
              <button
                type="button"
                aria-expanded={showLlmPrompt}
                onClick={() => setShowLlmPrompt((s) => !s)}
                className="h-11 border-2 border-ink px-4 text-sm font-medium hover:bg-paper-raised"
              >
                {showLlmPrompt ? "Hide LLM prompt" : "Copy LLM prompt"}
              </button>
            </div>
          </form>

          {showLlmPrompt && (
            <div className="space-y-3 border-t-2 border-ink/20 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-ink/75">
                  Paste this prompt into Claude or Gemini before your rough task notes — tasks without an event default to General / Club-wide, and batches are capped at {MAX_IMPORT_ROWS} tasks.
                </p>
                <button
                  type="button"
                  onClick={handleCopyPrompt}
                  className="h-9 bg-ink px-4 text-xs font-medium text-paper hover:bg-clay-deep"
                >
                  {copiedPrompt ? "Copied ✓" : "Copy prompt"}
                </button>
              </div>
              {promptCopyError && (
                <p role="alert" className="text-xs text-clay-deep">
                  Clipboard access was blocked — select and copy the prompt below manually.
                </p>
              )}
              <textarea
                readOnly
                rows={12}
                value={llmPrompt}
                onFocus={(e) => e.currentTarget.select()}
                aria-label="LLM prompt"
                className="w-full border-2 border-ink/40 bg-paper-raised p-3 font-mono text-xs text-ink/90"
              />
            </div>
          )}
        </section>
      )}

      {/* Phase 2: 2-Column Card Staging View with Disjoint Tabs */}
      {draftRows && parseMeta && (
        <section className="space-y-5">
          <div className="space-y-3 border-2 border-ink bg-paper p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">Cross-check &amp; assign tasks</h2>
                <p className="text-xs text-ink/65">
                  Parsed {parseMeta.blockCount} JSON block{parseMeta.blockCount === 1 ? "" : "s"} ·{" "}
                  <strong>{counts.ready}</strong> ready · <strong>{counts.verify}</strong> to verify ·{" "}
                  <strong className={counts.willSkip > 0 ? "text-clay-deep" : ""}>{counts.willSkip}</strong> will skip
                  {parseMeta.skippedBlankOrSummaryCount > 0 && ` · ${parseMeta.skippedBlankOrSummaryCount} empty/summary entries ignored`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDraftRows(null);
                  setParseMeta(null);
                  setSelectedRows(new Set());
                  setCommitError(null);
                }}
                className="h-9 border-2 border-ink px-3 text-xs font-medium hover:bg-paper-raised"
              >
                Paste another JSON
              </button>
            </div>

            {parseMeta.warnings.length > 0 && (
              <div className="border border-ink/30 bg-paper-raised p-3 text-xs text-ink/80">
                {parseMeta.warnings.map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-2 border-t border-ink/15 pt-3">
              {(
                [
                  ["all", `All (${counts.total})`],
                  ["ready", `Ready (${counts.ready})`],
                  ["verify", `Verify (${counts.verify})`],
                  ["skip", `Will skip (${counts.willSkip})`],
                ] as [ViewFilter, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setViewFilter(id)}
                  className={`h-8 border-2 px-3 text-xs font-medium ${
                    viewFilter === id
                      ? "border-ink bg-ink text-paper"
                      : "border-ink/40 bg-paper text-ink hover:border-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Unified Bulk Edit Bar with a single Apply button */}
          <div className="space-y-3 border-2 border-ink/60 bg-paper-raised p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs uppercase tracking-widest text-ink/75">
                Bulk edit ({selectedRows.size} selected)
              </span>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => setSelectedRows(new Set(filteredValidated.map((v) => v.row.rowNumber)))}
                  className="underline underline-offset-4 hover:text-clay-deep"
                >
                  Select visible ({filteredValidated.length})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedRows(
                      new Set(filteredValidated.filter((v) => v.row.assignee === null).map((v) => v.row.rowNumber)),
                    )
                  }
                  className="underline underline-offset-4 hover:text-clay-deep"
                >
                  Select unassigned
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedRows(new Set())}
                  className="underline underline-offset-4 hover:text-clay-deep"
                >
                  Clear selection
                </button>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-4">
              <div>
                <EventSearchSelect
                  name="bulk_event"
                  label="Event"
                  events={selectableEvents}
                  value={bulkEvent}
                  allowGeneral={canPickGeneral}
                  generalLabel="Clear event (General)"
                  topAction={{ value: KEEP_SENTINEL, label: "— Keep existing —" }}
                  compact
                  onValueChange={setBulkEvent}
                />
              </div>

              <div>
                <div className="flex h-4 items-center justify-between gap-1">
                  <label htmlFor="bulk_dept_select" className="truncate font-mono text-xs uppercase tracking-widest leading-4 text-ink/60">
                    Department
                  </label>
                  {bulkDept !== KEEP_SENTINEL && (
                    <label
                      title="Clear assigned member if they do not belong to the new department"
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap text-[0.65rem] leading-4 text-ink/75"
                    >
                      <input
                        type="checkbox"
                        checked={bulkClearMismatch}
                        onChange={(e) => setBulkClearMismatch(e.target.checked)}
                        className="size-3 accent-[var(--color-clay-deep)]"
                      />
                      <span>Auto-clear</span>
                    </label>
                  )}
                </div>
                <select
                  id="bulk_dept_select"
                  value={bulkDept}
                  onChange={(e) => setBulkDept(e.target.value)}
                  className="mt-1 h-9 w-full border-2 border-ink bg-paper px-2 text-xs"
                >
                  <option value={KEEP_SENTINEL}>— Keep existing —</option>
                  <option value="">Club-wide (any dept)</option>
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <MemberSearchSelect
                  name="bulk_assignee"
                  label="Assignee"
                  profiles={bulkEligibleAssignees}
                  value={bulkAssignee}
                  emptyLabel="Unassigned (clear)"
                  topAction={{ value: KEEP_SENTINEL, label: "— Keep existing —" }}
                  placeholder="Pick assignee…"
                  compact
                  onValueChange={setBulkAssignee}
                />
              </div>

              <div>
                <MemberSearchSelect
                  name="bulk_buddy"
                  label="Task buddy"
                  profiles={profiles}
                  value={bulkBuddy}
                  emptyLabel="No buddy (clear)"
                  topAction={{ value: KEEP_SENTINEL, label: "— Keep existing —" }}
                  placeholder="Pick buddy…"
                  compact
                  onValueChange={setBulkBuddy}
                />
              </div>

              <div>
                <label className="block">
                  <span className="block font-mono text-xs uppercase tracking-widest leading-4 text-ink/60">
                    Priority
                  </span>
                  <select
                    value={bulkPriority}
                    onChange={(e) => setBulkPriority(e.target.value)}
                    className="mt-1 h-9 w-full border-2 border-ink bg-paper px-2 text-xs"
                  >
                    <option value={KEEP_SENTINEL}>— Keep existing —</option>
                    {TASK_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {TASK_PRIORITY_LABEL[p]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div>
                <div className="flex h-4 items-center justify-between gap-2">
                  <label htmlFor="bulk_due_input" className="font-mono text-xs uppercase tracking-widest leading-4 text-ink/60">
                    Due date
                  </label>
                  <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap text-[0.65rem] leading-4 text-ink/75">
                    <input
                      type="checkbox"
                      checked={bulkClearDueDate}
                      onChange={(e) => {
                        setBulkClearDueDate(e.target.checked);
                        if (e.target.checked) setBulkDueDate("");
                      }}
                      className="size-3 accent-[var(--color-clay-deep)]"
                    />
                    <span>Clear</span>
                  </label>
                </div>
                <input
                  id="bulk_due_input"
                  type="date"
                  value={bulkClearDueDate ? "" : bulkDueDate}
                  disabled={bulkClearDueDate}
                  onChange={(e) => setBulkDueDate(e.target.value)}
                  className="mt-1 h-9 w-full border-2 border-ink bg-paper px-2 text-xs disabled:opacity-50"
                />
              </div>

              <div>
                <label className="block">
                  <span className="block font-mono text-xs uppercase tracking-widest leading-4 text-ink/60">
                    Include / Skip
                  </span>
                  <select
                    value={bulkInclude}
                    onChange={(e) => setBulkInclude(e.target.value)}
                    className="mt-1 h-9 w-full border-2 border-ink bg-paper px-2 text-xs"
                  >
                    <option value={KEEP_SENTINEL}>— Keep existing —</option>
                    <option value="include">Include in import</option>
                    <option value="skip">Skip selected tasks</option>
                  </select>
                </label>
              </div>

              <div>
                <span aria-hidden="true" className="block h-4 select-none font-mono text-xs uppercase tracking-widest leading-4 text-transparent">
                  Apply
                </span>
                <div className="mt-1 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={selectedRows.size === 0 || !hasBulkChanges}
                    onClick={handleApplyBulk}
                    className="h-9 flex-1 bg-ink px-3 text-xs font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-40"
                  >
                    Apply to {selectedRows.size} selected
                  </button>
                  {hasBulkChanges && (
                    <button
                      type="button"
                      onClick={resetBulkControls}
                      className="h-9 border-2 border-ink/50 bg-paper px-2.5 text-xs hover:border-ink"
                    >
                      Reset
                    </button>
                  )}
                </div>
                {bulkAppliedMsg && (
                  <p className="mt-1 text-[0.7rem] font-medium text-ink">{bulkAppliedMsg}</p>
                )}
              </div>
            </div>
          </div>

          {filteredValidated.length === 0 ? (
            <p className="border-2 border-dashed border-ink/40 bg-paper-raised p-6 text-center text-sm text-ink/70">
              No tasks match this filter.
            </p>
          ) : (
            <ul className="space-y-4">
              {filteredValidated.map((v) => (
                <ImportTaskCard
                  key={v.row.rowNumber}
                  validated={v}
                  selected={selectedRows.has(v.row.rowNumber)}
                  actor={actor}
                  profiles={profiles}
                  selectableEvents={selectableEvents}
                  canPickGeneral={canPickGeneral}
                  onToggleSelect={handleToggleSelect}
                  onPatch={handlePatchRow}
                />
              ))}
            </ul>
          )}

          <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 border-2 border-ink bg-paper p-4 shadow-[4px_4px_0_0_var(--color-ink)]">
            <div className="text-sm">
              <strong>{counts.importable}</strong> task{counts.importable === 1 ? "" : "s"} will be imported
              {counts.verify > 0 && (
                <span className="ml-1 text-ink/70">
                  ({counts.ready} ready, {counts.verify} verify)
                </span>
              )}
              {counts.willSkip > 0 && (
                <span className="ml-2 text-clay-deep">
                  · <strong>{counts.willSkip}</strong> will skip with notes
                </span>
              )}
              {commitError && (
                <p role="alert" className="mt-1 text-xs font-medium text-clay-deep">
                  {commitError}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={counts.importable === 0 || commitPending}
              onClick={handleCommit}
              className="h-11 bg-ink px-6 text-sm font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50"
            >
              {commitPending
                ? "Importing tasks…"
                : `Import & assign ${counts.importable} task${counts.importable === 1 ? "" : "s"}`}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
