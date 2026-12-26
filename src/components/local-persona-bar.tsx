"use client";

import { useActionState } from "react";
import type { LocalPersonaOption } from "@/lib/local-dev-proxy";
import { switchLocalPersonaAction, type LocalAuthState } from "@/app/(admin)/local-auth-actions";

/** Strictly dev-only banner rendered when NEXT_PUBLIC_SUPABASE_URL points to local loopback proxy. */
export function LocalPersonaBar({
  current,
  personas,
  redirectTo,
}: {
  current?: string;
  personas: LocalPersonaOption[];
  redirectTo?: string;
}) {
  const [state, action, pending] = useActionState(switchLocalPersonaAction, { message: null } as LocalAuthState);
  if (personas.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-dashed border-clay-deep bg-clay/15 px-6 py-2 text-xs">
      <p className="font-mono uppercase tracking-wider text-ink">
        <strong>LOCAL DOCKER REPLICA</strong>
        {current ? ` · Active: @${current}` : " · Signed out"}
      </p>
      <form action={action} className="flex flex-wrap items-center gap-2">
        {redirectTo && <input type="hidden" name="redirect_to" value={redirectTo} />}
        <select
          key={current || "none"}
          name="persona"
          defaultValue={current || personas[0]?.username}
          disabled={pending}
          onChange={(e) => {
            if (current) e.currentTarget.form?.requestSubmit();
          }}
          aria-label="Local test persona"
          className="h-8 border-2 border-ink bg-paper px-2 text-xs font-medium disabled:opacity-60"
        >
          {personas.map((p) => (
            <option key={p.username} value={p.username}>
              {p.displayName} (@{p.username}) — CMS: {p.cmsRole} · Tasks: {p.taskRole}
              {p.department ? ` (${p.department})` : ""}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={pending}
          className="h-8 bg-ink px-3 font-mono text-[0.65rem] uppercase tracking-wider text-paper transition-colors hover:bg-clay-deep disabled:opacity-60"
        >
          {pending ? "Switching…" : current ? "Switch" : "Sign in locally"}
        </button>
        {state.message && (
          <span role="alert" className="text-xs font-medium text-clay-deep">
            {state.message}
          </span>
        )}
      </form>
    </div>
  );
}
