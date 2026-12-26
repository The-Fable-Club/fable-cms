import Link from "next/link";
import { requireCan } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Activity" };

type Entry = { id: number; at: string; actor: string; entity: string; entity_id: string | null; action: string; detail: Record<string, unknown> | null };

const NOUN: Record<string, string> = {
  applications: "application",
  registrations: "registration",
  events: "event",
  members: "member",
  aims: "aim",
  club_settings: "club setting",
  media: "media file",
  releases: "release",
  admins: "CMS access",
  event_questions: "question",
  attendance_roster: "attendance roster",
  attendance_marks: "attendance mark",
  attendance_checkpoints: "attendance checkpoint",
  tasks: "task",
  task_profiles: "club profile",
  event_coordinators: "event coordinator",
  task_interests: "task interest",
  task_updates: "task update",
};
const VERB: Record<string, string> = { insert: "added", update: "changed", delete: "deleted" };

const show = (v: unknown) => {
  if (v === null || v === undefined || v === "") return "empty";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > 160 ? `${s.slice(0, 160)}…` : s;
};

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";

export default async function Activity({ searchParams }: { searchParams: Promise<{ entity?: string; id?: string; actor?: string }> }) {
  await requireCan("view_activity");
  const sp = await searchParams;
  const supabase = await createClient();

  let q = supabase.from("audit_log").select("id, at, actor, entity, entity_id, action, detail").order("id", { ascending: false }).limit(300);
  if (sp.entity) q = q.eq("entity", sp.entity);
  if (sp.id) q = q.eq("entity_id", sp.id);
  if (sp.actor) q = q.eq("actor", sp.actor);
  const { data, error } = await q;
  const rows = (data ?? []) as Entry[];

  // the choices for the filters
  const { data: seen } = await supabase.from("audit_log").select("actor, entity").order("id", { ascending: false }).limit(5000);
  const actors = [...new Set((seen ?? []).map((r) => r.actor as string))].sort();
  const entities = [...new Set((seen ?? []).map((r) => r.entity as string))].sort();

  // names for the records, so an entry reads "application: Asha (25BCE0001)" rather than "#198"
  const ids = (entity: string, extraCol?: string) => {
    const out = new Set<number>();
    for (const r of rows) {
      if (r.entity === entity && r.entity_id) {
        const n = Number(r.entity_id);
        if (Number.isFinite(n)) out.add(n);
      }
      if (extraCol && r.detail && r.detail[extraCol] != null) {
        const n = Number(r.detail[extraCol]);
        if (Number.isFinite(n)) out.add(n);
      }
    }
    return [...out];
  };
  const names = new Map<string, string>();
  const profileHandles = [...new Set(
    rows
      .filter((r) => r.entity === "task_profiles" && r.entity_id)
      .map((r) => String(r.entity_id).toLowerCase()),
  )];
  const lookups: [string, string, number[], (r: Record<string, unknown>) => string][] = [
    ["applications", "id, name, reg_no", ids("applications"), (r) => `${r.name} (${r.reg_no})`],
    ["registrations", "id, name, reg_no", ids("registrations"), (r) => `${r.name}${r.reg_no ? ` (${r.reg_no})` : ""}`],
    ["events", "id, title", [...new Set([...ids("events"), ...ids("event_coordinators", "event_id")])], (r) => String(r.title)],
    ["members", "id, name", ids("members"), (r) => String(r.name)],
    ["tasks", "id, title", [...new Set([...ids("tasks"), ...ids("task_updates", "task_id"), ...ids("task_interests", "task_id")])], (r) => String(r.title)],
  ];
  await Promise.all([
    ...lookups.map(async ([table, cols, list, label]) => {
      if (!list.length) return;
      const { data: found } = await supabase.from(table).select(cols).in("id", list);
      for (const r of (found ?? []) as unknown as Record<string, unknown>[]) names.set(`${table}:${r.id}`, label(r));
    }),
    (async () => {
      if (!profileHandles.length) return;
      const { data: found } = await supabase
        .from("task_profiles")
        .select("github_username, display_name")
        .in("github_username", profileHandles);
      for (const r of (found ?? []) as { github_username: string; display_name: string }[]) {
        names.set(
          `task_profiles:${r.github_username}`,
          r.display_name ? `${r.display_name} (@${r.github_username})` : `@${r.github_username}`,
        );
      }
    })(),
  ]);
  const nameOf = (e: Entry) => {
    if (!e.entity_id) return "";
    const known = names.get(`${e.entity}:${e.entity_id}`);
    if (known) return known;
    const d = e.detail as Record<string, unknown> | null;
    if ((e.entity === "task_updates" || e.entity === "task_interests") && d?.task_id) {
      const taskLabel = names.get(`tasks:${d.task_id}`) ?? `task #${d.task_id}`;
      return d.github_username ? `${taskLabel} (@${d.github_username})` : taskLabel;
    }
    if (e.entity === "event_coordinators" && d?.event_id) {
      const evLabel = names.get(`events:${d.event_id}`) ?? `event #${d.event_id}`;
      return d.github_username ? `@${d.github_username} (${evLabel})` : evLabel;
    }
    if (e.action === "delete" && d && (d.name || d.title)) return `${d.name ?? d.title}${d.reg_no ? ` (${d.reg_no})` : ""}`;
    return /^\d+$/.test(e.entity_id) ? `#${e.entity_id}` : `@${e.entity_id}`;
  };

  const filtered = Boolean(sp.entity || sp.id || sp.actor);
  const select = "mt-1 block h-10 border-2 border-ink bg-paper px-2";

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold">Activity</h1>
      <p className="text-sm text-ink/60">
        Every change to the CMS is recorded here by the database itself, with who made it: a GitHub name for someone signed in, &ldquo;public&rdquo; for the site&rsquo;s forms, and &ldquo;database&rdquo; for scripts run straight against
        the database. Nobody can edit or delete these entries. Recording started on 17 Dec 2026; nothing before that is known.
      </p>

      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="block">
          <span className="font-mono text-xs uppercase tracking-wider text-ink/60">What</span>
          <select name="entity" defaultValue={sp.entity ?? ""} className={select}>
            <option value="">Everything</option>
            {entities.map((e) => (
              <option key={e} value={e}>
                {NOUN[e] ?? e}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="font-mono text-xs uppercase tracking-wider text-ink/60">Who</span>
          <select name="actor" defaultValue={sp.actor ?? ""} className={select}>
            <option value="">Anyone</option>
            {actors.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        {sp.id && <input type="hidden" name="id" value={sp.id} />}
        <button type="submit" className="h-10 bg-ink px-4 text-sm font-medium text-paper transition-colors hover:bg-clay-deep">
          Show
        </button>
        {filtered && (
          <Link href="/activity" className="text-sm underline underline-offset-4 hover:text-clay-deep">
            Clear
          </Link>
        )}
      </form>
      {sp.id && (
        <p className="text-sm">
          Showing one record only ({NOUN[sp.entity ?? ""] ?? sp.entity} #{sp.id}).
        </p>
      )}

      {error && <p role="alert" className="border-2 border-clay-deep p-3 text-sm">Could not load the activity: {error.message}</p>}
      {rows.length === 0 && !error && <p className="text-ink/60">Nothing recorded{filtered ? " for this filter" : " yet"}.</p>}

      <ul className="divide-y-2 divide-ink border-y-2 border-ink">
        {rows.map((e) => {
          const d = e.detail ?? {};
          const changes = e.action === "update" ? Object.entries(d as Record<string, { from: unknown; to: unknown }>) : [];
          return (
            <li key={e.id} className="space-y-1 px-2 py-3 text-sm">
              <p>
                <span className="text-ink/60">{when(e.at)}</span> · <strong>{e.actor}</strong> {VERB[e.action] ?? e.action} {NOUN[e.entity] ?? e.entity}{" "}
                {e.entity_id && (
                  <Link href={`/activity?entity=${encodeURIComponent(e.entity)}&id=${encodeURIComponent(e.entity_id)}`} className="underline underline-offset-4 hover:text-clay-deep">
                    {nameOf(e)}
                  </Link>
                )}
              </p>
              {changes.length > 0 && (
                <ul className="ml-4 list-disc text-ink/80">
                  {changes.map(([field, c]) => (
                    <li key={field}>
                      <span className="font-mono text-xs">{field}</span>: {show(c?.from)} → {show(c?.to)}
                    </li>
                  ))}
                </ul>
              )}
              {e.action !== "update" && e.detail && (
                <details className="ml-4 text-ink/80">
                  <summary className="cursor-pointer text-ink/60">{e.action === "delete" ? "What was deleted" : "What was added"}</summary>
                  <ul className="mt-1 list-disc pl-4">
                    {Object.entries(d).map(([field, v]) => (
                      <li key={field}>
                        <span className="font-mono text-xs">{field}</span>: {show(v)}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length === 300 && <p className="text-sm text-ink/60">Showing the latest 300. Filter to see older entries.</p>}
    </div>
  );
}
