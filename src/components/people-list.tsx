"use client";

import { startTransition, useActionState, useMemo, useState } from "react";
import { ROLES, ROLE_INFO, type Role } from "@/lib/roles";
import { DEPARTMENTS, TASK_ROLE_LABEL, taskRoleFor, type ClubDivision, type TaskRole } from "@/lib/tasks";
import { removeAdminAction, savePeopleBatchAction, type AdminsState } from "@/app/(admin)/admins/actions";

export type PersonListRow = {
  github_username: string;
  role: Role;
  display_name: string;
  department: ClubDivision | null;
  task_role: TaskRole;
  added_by: string | null;
};

type DraftEdit = { role?: Role; department?: ClubDivision | null };

const BATCH_FORM_ID = "people-batch-form";

export function PeopleList({
  rows,
  meUsername,
  meIsOwner,
}: {
  rows: PersonListRow[];
  meUsername: string;
  meIsOwner: boolean;
}) {
  const [state, batchAction, pending] = useActionState(savePeopleBatchAction, { message: null, ok: false } as AdminsState);
  const rowsSig = useMemo(
    () => rows.map((r) => `${r.github_username}:${r.role}:${r.department ?? ""}`).join("|"),
    [rows],
  );
  const [prevSig, setPrevSig] = useState(rowsSig);
  const [edits, setEdits] = useState<Record<string, DraftEdit>>({});
  if (rowsSig !== prevSig) {
    setPrevSig(rowsSig);
    setEdits({});
  }
  const [query, setQuery] = useState("");
  const [filterDept, setFilterDept] = useState<"all" | "Board" | "unassigned" | (typeof DEPARTMENTS)[number]>("all");

  const effectiveRow = (r: PersonListRow) => {
    const patch = edits[r.github_username];
    const role = patch?.role ?? r.role;
    let department = patch && "department" in patch ? (patch.department ?? null) : r.department;
    if (department === "Board" && role !== "admin" && role !== "owner") {
      department = null;
    }
    return {
      role,
      department,
      taskRole: taskRoleFor(role, department),
      dirty: role !== r.role || department !== r.department,
    };
  };

  const dirtyCount = rows.reduce((n, r) => n + (effectiveRow(r).dirty ? 1 : 0), 0);

  const counts = useMemo(() => {
    let board = 0;
    let leads = 0;
    let members = 0;
    let unassigned = 0;
    for (const r of rows) {
      if (r.task_role === "board") board++;
      else if (r.task_role === "lead") leads++;
      else members++;
      if (!r.department) unassigned++;
    }
    return { board, leads, members, unassigned };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^@/, "");
    return rows.filter((r) => {
      if (filterDept === "unassigned" && r.department !== null) return false;
      if (filterDept !== "all" && filterDept !== "unassigned" && r.department !== filterDept) return false;
      if (!q) return true;
      return [r.display_name, r.github_username, r.department ?? "", ROLE_INFO[r.role].label, TASK_ROLE_LABEL[r.task_role]].some((s) =>
        s.toLowerCase().includes(q),
      );
    });
  }, [rows, query, filterDept]);

  function setRole(username: string, nextRole: Role, base: PersonListRow) {
    setEdits((prev) => {
      const cur = prev[username] ?? {};
      const next: DraftEdit = { ...cur, role: nextRole };
      const nextDept = "department" in cur ? cur.department : base.department;
      if (nextDept === "Board" && nextRole !== "admin" && nextRole !== "owner") {
        next.department = null;
      }
      return { ...prev, [username]: next };
    });
  }

  function setDept(username: string, nextDept: ClubDivision | null) {
    setEdits((prev) => ({
      ...prev,
      [username]: { ...(prev[username] ?? {}), department: nextDept },
    }));
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono text-xs uppercase tracking-wider text-ink/70">
          {rows.length} people · Board ({counts.board}) · Leads ({counts.leads}) · Members ({counts.members}) · No dept ({counts.unassigned})
        </p>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, @username, or dept…"
          aria-label="Search people"
          className="h-9 w-full border-2 border-ink bg-paper px-3 text-sm sm:w-64"
        />
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ["all", "All"],
            ["Board", "Board"],
            ...DEPARTMENTS.map((d) => [d, d] as const),
            ["unassigned", "Unassigned"],
          ] as const
        ).map(([key, label]) => {
          const active = filterDept === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setFilterDept(key)}
              className={`border-2 border-ink px-2.5 py-0.5 font-mono text-[0.7rem] uppercase tracking-wider transition-colors ${
                active ? "bg-ink text-paper" : "bg-paper text-ink hover:bg-paper-raised"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Standalone batch form linked to every row select via HTML `form` attribute (avoids nested forms with Remove). */}
      <form
        id={BATCH_FORM_ID}
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          startTransition(() => batchAction(data));
        }}
      />

      <ul className="divide-y-2 divide-ink border-y-2 border-ink">
        {rows.map((r) => {
          const visible = filtered.some((f) => f.github_username === r.github_username);
          const eff = effectiveRow(r);
          const canEditDept = meIsOwner || (r.role !== "owner" && r.department !== "Board");
          const canPickBoard = meIsOwner && (eff.role === "admin" || eff.role === "owner");
          const canEditRole = meIsOwner && r.github_username !== meUsername;

          return (
            <li
              key={r.github_username}
              className={`${visible ? "flex flex-wrap items-center gap-x-4 gap-y-2 px-2 py-3" : "hidden"} ${eff.dirty ? "bg-clay/10" : ""}`}
            >
              <div className="min-w-48 flex-1">
                <span className="font-medium">{r.display_name || `@${r.github_username}`}</span>
                <span className="ml-2 font-mono text-xs text-ink/50">@{r.github_username}</span>
                {r.github_username === meUsername && <span className="ml-2 text-xs text-ink/50">(you)</span>}
                <span className="ml-2 bg-ink/10 px-1.5 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider text-ink/80">
                  {TASK_ROLE_LABEL[eff.taskRole]}
                </span>
                <span className="ml-2 text-xs text-ink/50">added by {r.added_by ?? "?"}</span>
              </div>

              {canEditDept ? (
                <select
                  form={BATCH_FORM_ID}
                  name={`dept:${r.github_username}`}
                  value={eff.department ?? ""}
                  onChange={(e) => setDept(r.github_username, (e.target.value || null) as ClubDivision | null)}
                  aria-label={`Department of ${r.github_username}`}
                  className="h-9 border-2 border-ink bg-paper px-2 text-sm"
                >
                  <option value="">Unassigned</option>
                  {canPickBoard && <option value="Board">Board</option>}
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="bg-ink/10 px-2 py-1 font-mono text-[0.65rem] uppercase tracking-wider text-ink">
                  {r.department ?? "Unassigned"}
                </span>
              )}

              {canEditRole ? (
                <select
                  form={BATCH_FORM_ID}
                  name={`role:${r.github_username}`}
                  value={eff.role}
                  onChange={(e) => setRole(r.github_username, e.target.value as Role, r)}
                  aria-label={`Role of ${r.github_username}`}
                  className="h-9 border-2 border-ink bg-paper px-2 text-sm"
                >
                  {[...ROLES].reverse().map((x) => (
                    <option key={x} value={x}>
                      {ROLE_INFO[x].label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="bg-ink px-1.5 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider text-paper">
                  {ROLE_INFO[r.role].label}
                </span>
              )}

              {canEditRole && (
                <form action={removeAdminAction}>
                  <input type="hidden" name="username" value={r.github_username} />
                  <button type="submit" className="h-9 px-2 text-sm underline underline-offset-4 hover:text-clay-deep">
                    Remove
                  </button>
                </form>
              )}
            </li>
          );
        })}
        {filtered.length === 0 && (
          <li className="px-2 py-6 text-sm text-ink/60">No people match your filter.</li>
        )}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            form={BATCH_FORM_ID}
            disabled={pending || dirtyCount === 0}
            className="h-11 bg-ink px-6 font-medium text-paper transition-colors hover:bg-clay-deep disabled:cursor-not-allowed disabled:opacity-40"
          >
            {pending ? "Saving…" : dirtyCount > 0 ? `Save changes (${dirtyCount})` : "Save changes"}
          </button>
          {dirtyCount > 0 && (
            <button
              type="button"
              onClick={() => setEdits({})}
              className="text-sm underline underline-offset-4 hover:text-clay-deep"
            >
              Discard unsaved
            </button>
          )}
        </div>
        {state.message && (
          <p role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-ink/80" : "text-clay-deep"}`}>
            {state.message}
          </p>
        )}
      </div>
    </section>
  );
}
