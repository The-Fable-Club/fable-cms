import type { LocalPersonaOption } from "@/lib/local-dev-proxy";
import { switchLocalPersonaAction } from "@/app/(admin)/local-auth-actions";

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
  if (personas.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-dashed border-clay-deep bg-clay/15 px-6 py-2 text-xs">
      <p className="font-mono uppercase tracking-wider text-ink">
        <strong>LOCAL DOCKER REPLICA</strong> · Real PostgREST + RLS · Persona:
      </p>
      <form action={switchLocalPersonaAction} className="flex flex-wrap items-center gap-2">
        {redirectTo && <input type="hidden" name="redirect_to" value={redirectTo} />}
        <select
          name="persona"
          defaultValue={current || personas[0]?.username}
          aria-label="Local test persona"
          className="h-8 border-2 border-ink bg-paper px-2 text-xs font-medium"
        >
          {personas.map((p) => (
            <option key={p.username} value={p.username}>
              {p.displayName} (@{p.username}) — CMS: {p.cmsRole} · Club: {p.taskRole}
              {p.department ? ` (${p.department})` : ""}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="h-8 bg-ink px-3 font-mono text-[0.65rem] uppercase tracking-wider text-paper transition-colors hover:bg-clay-deep"
        >
          {current ? "Switch" : "Sign in locally"}
        </button>
      </form>
    </div>
  );
}
