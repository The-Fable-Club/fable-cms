import Link from "next/link";
import { PublishPanel } from "@/components/publish-panel";
import { requireAdmin } from "@/lib/auth";
import { isLocalTasksDev } from "@/lib/local-dev";
import { can, ROLE_INFO } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { hasOversightTabs, tasksForTab, todayIst } from "@/lib/tasks";
import { getTaskActor, listTaskProfiles, listVisibleTasks } from "@/lib/tasks-db";

export const metadata = { title: "Dashboard" };

const CONTENT_TABLES = ["events", "members", "aims", "club_settings"] as const;

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const admin = await requireAdmin();
  const { error: notice } = await searchParams;
  const localDev = isLocalTasksDev();

  const [actor, profiles, taskRes] = await Promise.all([
    getTaskActor(admin.username),
    listTaskProfiles(),
    listVisibleTasks(),
  ]);
  const profileMap = new Map(profiles.map((p) => [p.github_username.toLowerCase(), p]));
  const today = todayIst();
  const emptyFilter = { dept: "all" as const, status: "all" as const, eventId: "all" as const, person: "", priority: "all" as const, overdue: false, q: "" };
  const myTaskCount = tasksForTab(taskRes.rows, actor, { ...emptyFilter, tab: "mine" }, profileMap, today).length;
  const poolTaskCount = tasksForTab(taskRes.rows, actor, { ...emptyFilter, tab: "pool" }, profileMap, today).length;
  const reviewTaskCount = hasOversightTabs(actor)
    ? tasksForTab(taskRes.rows, actor, { ...emptyFilter, tab: "review" }, profileMap, today).length
    : null;

  let events = 0;
  let members = 0;
  let aims = 0;
  let newApps = 0;
  let newRegs = 0;
  let newQs = 0;
  let unpublished = 0;
  type ReleaseInfo = { id: number; published_at: string; published_by: string };
  let last: ReleaseInfo | null = null;
  let lastPublishedAt: string | null = null;
  let lastPublishedBy: string | null = null;

  if (!localDev) {
    // The user's own session: row level security applies to every query below.
    const supabase = await createClient();

    const count = async (table: string, filter?: { col: string; gt?: string; eq?: string }) => {
      let q = supabase.from(table).select("*", { count: "exact", head: true });
      if (filter?.gt) q = q.gt(filter.col, filter.gt);
      if (filter?.eq) q = q.eq(filter.col, filter.eq);
      const { count: n } = await q;
      return n ?? 0;
    };

    // Unanswered, not hidden (0 before migration 0007).
    const countNewQuestions = async () => {
      const { count: n } = await supabase.from("event_questions").select("*", { count: "exact", head: true }).is("answer", null).eq("hidden", false);
      return n ?? 0;
    };

    const lastRes = await supabase
      .from("releases")
      .select("id, published_at, published_by")
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    last = (lastRes.data as ReleaseInfo | null) ?? null;
    lastPublishedAt = last ? last.published_at : null;
    lastPublishedBy = last ? last.published_by : null;

    const [ev, mem, am, na, nr, nq, ...changed] = await Promise.all([
      count("events"),
      count("members"),
      count("aims"),
      count("applications", { col: "status", eq: "new" }),
      count("registrations", { col: "status", eq: "new" }),
      countNewQuestions(),
      // "Unpublished changes": rows edited since the last release (or everything, before the first one).
      ...CONTENT_TABLES.map((t) => (last ? count(t, { col: "updated_at", gt: last.published_at }) : count(t))),
    ]);
    events = ev;
    members = mem;
    aims = am;
    newApps = na;
    newRegs = nr;
    newQs = nq;
    unpublished = changed.reduce((a, b) => a + b, 0);
  }

  const taskCards: { label: string; value: number; href: string; alert?: boolean }[] = [
    { label: "My active tasks", value: myTaskCount, href: "/tasks?tab=mine" },
    { label: "Claimable open tasks", value: poolTaskCount, href: "/tasks?tab=pool", alert: poolTaskCount > 0 },
    ...(reviewTaskCount !== null
      ? [{ label: "Tasks in review", value: reviewTaskCount, href: "/tasks?tab=review", alert: reviewTaskCount > 0 }]
      : []),
  ];

  const cards = localDev
    ? []
    : [
        ...(can(admin.role, "edit_draft_events") ? [{ label: "Events", value: events }] : []),
        ...(can(admin.role, "manage_members") ? [{ label: "Members", value: members }, { label: "Aims", value: aims }] : []),
        { label: "New applications", value: newApps },
        { label: "New registrations", value: newRegs },
        { label: "Unanswered questions", value: newQs },
      ];

  return (
    <div className="space-y-10">
      {notice === "not-allowed" && (
        <p role="alert" className="border-2 border-clay-deep p-3 text-sm">
          Your level ({ROLE_INFO[admin.role].label}) can&apos;t open that page.
        </p>
      )}
      <section>
        <h1 className="text-3xl font-semibold">Dashboard</h1>
        <p className="mt-1 text-sm text-ink/60">
          Signed in as {ROLE_INFO[admin.role].label}. {ROLE_INFO[admin.role].summary}
        </p>
        <dl className="mt-6 grid gap-px border-2 border-ink bg-ink sm:grid-cols-2 lg:grid-cols-3">
          {taskCards.map((c) => (
            <Link key={c.label} href={c.href} className={`block p-5 transition-colors hover:bg-paper-raised ${c.alert ? "bg-clay/20" : "bg-paper"}`}>
              <dt className="font-mono text-xs uppercase tracking-widest text-ink/60">{c.label}</dt>
              <dd className={`mt-2 text-4xl font-semibold tabular-nums ${c.alert ? "text-clay-deep" : ""}`}>{c.value}</dd>
            </Link>
          ))}
          {cards.map((c) => (
            <div key={c.label} className="bg-paper p-5">
              <dt className="font-mono text-xs uppercase tracking-widest text-ink/60">{c.label}</dt>
              <dd className="mt-2 text-4xl font-semibold tabular-nums">{c.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {!localDev && can(admin.role, "publish") && (
      <section className="border-2 border-ink p-6">
        <h2 className="text-xl font-semibold">Publishing</h2>
        <p className="mt-2 text-sm text-ink/70">
          {lastPublishedAt && lastPublishedBy
            ? `Last published ${new Date(lastPublishedAt).toLocaleString("en-GB", { timeZone: "Asia/Kolkata" })} IST by @${lastPublishedBy}.`
            : "Nothing has been published yet."}{" "}
          <strong className="text-ink">{unpublished}</strong> {unpublished === 1 ? "row has" : "rows have"} changed
          since then.
        </p>
        <PublishPanel unpublished={unpublished} hookConfigured={Boolean(process.env.VERCEL_DEPLOY_HOOK_URL?.trim())} />
      </section>
      )}
    </div>
  );
}
