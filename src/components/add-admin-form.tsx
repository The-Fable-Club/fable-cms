"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { ROLE_INFO, type Role } from "@/lib/roles";
import { DEPARTMENTS } from "@/lib/tasks";
import { addAdminAction, type AdminsState } from "@/app/(admin)/admins/actions";

/** `roles`: the levels this person may give, highest first. */
export function AddAdminForm({ roles, isOwner }: { roles: Role[]; isOwner: boolean }) {
  const [state, action, pending] = useActionState(addAdminAction, { message: null, ok: false } as AdminsState);
  const [selectedRole, setSelectedRole] = useState<Role>("member");
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!state.ok) return;
    for (const name of ["display_name", "username"]) {
      const input = formRef.current?.elements.namedItem(name);
      if (input instanceof HTMLInputElement) input.value = "";
    }
  }, [state]);
  const canPickBoard = isOwner && (selectedRole === "admin" || selectedRole === "owner");

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
      className="flex flex-wrap items-end gap-3 border-2 border-ink p-4">
      <label className="block min-w-40 flex-1">
        <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Name</span>
        <input
          name="display_name"
          required
          minLength={2}
          maxLength={80}
          placeholder="Priya Nair"
          autoComplete="off"
          className="mt-1 block h-11 w-full border-2 border-ink bg-paper px-3 text-sm"
        />
      </label>
      <label className="block min-w-36 flex-1">
        <span className="font-mono text-xs uppercase tracking-widest text-ink/60">GitHub username</span>
        <input
          name="username"
          required
          placeholder="octocat"
          autoComplete="off"
          className="mt-1 block h-11 w-full border-2 border-ink bg-paper px-3 text-sm"
        />
      </label>
      <label className="block">
        <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Role</span>
        <select
          name="role"
          value={selectedRole}
          onChange={(e) => setSelectedRole(e.target.value as Role)}
          className="mt-1 block h-11 border-2 border-ink bg-paper px-2 text-sm"
        >
          {roles.map((r) => (
            <option key={r} value={r}>
              {ROLE_INFO[r].label}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="font-mono text-xs uppercase tracking-widest text-ink/60">Department</span>
        <select
          name="department"
          defaultValue=""
          key={canPickBoard ? "board-ok" : "no-board"}
          className="mt-1 block h-11 border-2 border-ink bg-paper px-2 text-sm"
        >
          <option value="">Unassigned</option>
          {canPickBoard && <option value="Board">Board</option>}
          {DEPARTMENTS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={pending} className="h-11 bg-ink px-6 font-medium text-paper transition-colors hover:bg-clay-deep disabled:opacity-50">
        {pending ? "Adding…" : "Add"}
      </button>
      {state.message && (
        <p role={state.ok ? "status" : "alert"} className={`w-full text-sm ${state.ok ? "" : "text-clay-deep"}`}>
          {state.message}
        </p>
      )}
    </form>
  );
}
