import type { LocalPersonaOption } from "@/lib/local-tasks-pg";
import { switchLocalPersonaAction } from "@/app/(admin)/local-persona-actions";

/** Strictly dev-only banner rendered when LOCAL_TASKS_PG=1 (local Docker Postgres mode). */
export function LocalPersonaBar({
  current,
  personas,
}: {
  current: string;
  personas: LocalPersonaOption[];
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-dashed border-clay-deep bg-clay/15 px-6 py-2 text-xs">
      <p className="font-mono uppercase tracking-wider text-ink">
        <strong>LOCAL DOCKER DB</strong> · Zero cloud connection · Switch test persona:
      </p>
      <form action={switchLocalPersonaAction} className="flex flex-wrap items-center gap-2">
        <select
          name="persona"
          defaultValue={current}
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
          Switch
        </button>
      </form>
    </div>
  );
}
