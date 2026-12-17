"use client";

import Link from "next/link";
import { useState } from "react";
import {
  APP_STATUSES,
  CURRENT_INTAKE,
  PREF_LABEL,
  PREF_RANKS,
  REPLIES,
  STATUS_LABEL,
  TEAMS,
  countByStatus,
  filterQuery,
  matches,
  preferenceEntries,
  replyMailto,
  safeHttpUrl,
  singleAnswer,
  teamAnswers,
  whatsappLink,
  type AppFilters,
  type Application,
  type ReplyKind,
  type TeamAnswer,
} from "@/lib/applications";
import { setStatusAction } from "../inbox-actions";

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const label = "font-mono text-xs uppercase tracking-wider text-ink/60";
const chip = "border-2 border-ink px-3 py-1 font-mono text-xs uppercase tracking-wider aria-[current=page]:bg-ink aria-[current=page]:text-paper";
const tone: Record<string, string> = {
  new: "bg-clay-deep text-paper", // needs someone to read it
  reviewed: "border-2 border-ink text-ink",
  shortlisted: "bg-clay text-ink",
  accepted: "bg-ink text-paper",
  rejected: "bg-ink/15 text-ink",
};

function PrefSection({
  heading,
  tools,
  answers,
}: {
  heading: string;
  tools: string | null | undefined;
  answers: TeamAnswer[];
}) {
  if (!tools && answers.length === 0) return null;
  return (
    <div className="min-w-0 space-y-2 border-l-2 border-ink/20 pl-3 md:col-span-2">
      <p className={label}>{heading}</p>
      {tools && (
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
          <span className="font-medium text-ink/70">Tools:</span> {tools}
        </p>
      )}
      {answers.map((x, i) => (
        <div key={i} className="min-w-0 pt-1">
          <p className="text-ink/60 [overflow-wrap:anywhere]">{x.q}</p>
          <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{x.a}</p>
        </div>
      ))}
    </div>
  );
}

export function ApplicationsView({
  all,
  filters,
  expand,
  triage,
  intakes,
  errorMessage,
}: {
  all: Application[];
  filters: AppFilters;
  expand: boolean;
  triage: boolean;
  intakes: string[];
  errorMessage: string | null;
}) {
  const [q, setQ] = useState(filters.q);
  const keep = (href: string, on = expand) => (on ? `${href}${href.includes("?") ? "&" : "?"}expand=1` : href);

  // Filter search text locally so typing never re-fetches from Supabase.
  const trimmedQ = q.trim().slice(0, 80);
  const viewFilters: AppFilters = { ...filters, q: trimmedQ };
  const counts = countByStatus(all, viewFilters);
  const rows = all.filter((a) => matches(a, viewFilters));
  const exportHref = `/export/applications${filterQuery(viewFilters)}`;
  const serverFiltersActive = filters.team !== "all" || filters.pref !== "all" || filters.intake !== CURRENT_INTAKE;

  function updateQ(next: string) {
    setQ(next);
    const qs = filterQuery({ ...filters, q: next.trim().slice(0, 80) });
    window.history.replaceState(null, "", keep(`/applications${qs}`));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold">Applications</h1>
        <a href={exportHref} className="inline-flex h-11 items-center border-2 border-ink px-6 font-medium transition-colors hover:bg-ink hover:text-paper">
          Download CSV (this view)
        </a>
      </div>
      <p className="text-sm text-ink/60">
        From the Join page. The steps: <strong>New</strong> → <strong>Reviewed</strong> → <strong>Invited to chat</strong> → <strong>Accepted</strong> or{" "}
        <strong>Not selected</strong>. Applicants are promised a reply within a week. Reply drafts open in your own mail app with the club mailbox copied in.
        {!triage && " You can read applications; changing a step needs Admin."}
      </p>
      {errorMessage && (
        <p role="alert" className="border-2 border-clay-deep p-3 text-sm">
          Could not load applications: {errorMessage}
        </p>
      )}

      {/* filters: search runs client-side; team/pref/intake remain a plain GET form */}
      <form method="get" className="flex flex-wrap items-end gap-3 border-2 border-ink p-4">
        {filters.status !== "all" && <input type="hidden" name="status" value={filters.status} />}
        {expand && <input type="hidden" name="expand" value="1" />}
        <label className="block min-w-52 flex-1">
          <span className={label}>Search name, reg. no., email or programme</span>
          <input
            name="q"
            value={q}
            onChange={(e) => updateQ(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
            className="mt-1 block h-10 w-full border-2 border-ink bg-paper px-2"
          />
        </label>
        <label className="block">
          <span className={label}>Team</span>
          <select name="team" defaultValue={filters.team} className="mt-1 block h-10 border-2 border-ink bg-paper px-2">
            <option value="all">All teams</option>
            {TEAMS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={label}>Preference</span>
          <select name="pref" defaultValue={filters.pref} className="mt-1 block h-10 border-2 border-ink bg-paper px-2">
            {PREF_RANKS.map((r) => (
              <option key={r} value={r}>
                {PREF_LABEL[r]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={label}>Intake</span>
          <select name="intake" defaultValue={filters.intake} className="mt-1 block h-10 border-2 border-ink bg-paper px-2">
            {intakes.map((i) => (
              <option key={i} value={i}>
                {i === "pre-launch" ? "pre-launch (trials)" : i}
              </option>
            ))}
            <option value="all">All intakes</option>
          </select>
        </label>
        <button type="submit" className="h-10 bg-ink px-4 text-sm font-medium text-paper transition-colors hover:bg-clay-deep">
          Apply filters
        </button>
        {(trimmedQ || serverFiltersActive) && (
          <Link
            href={keep(`/applications${filterQuery({ ...viewFilters, q: "", team: "all", pref: "all", intake: CURRENT_INTAKE })}`)}
            onClick={(e) => {
              if (!serverFiltersActive) {
                e.preventDefault();
                updateQ("");
              } else {
                setQ("");
              }
            }}
            className="h-10 px-2 text-sm leading-10 underline underline-offset-4"
          >
            Clear
          </Link>
        )}
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Filter by step" className="flex flex-wrap gap-2">
          {(["all", ...APP_STATUSES] as const).map((s) => (
            <Link key={s} href={keep(`/applications${filterQuery(viewFilters, { status: s })}`)} aria-current={filters.status === s ? "page" : undefined} className={chip}>
              {s === "all" ? "All" : STATUS_LABEL[s]} ({counts[s]})
            </Link>
          ))}
        </nav>
        {rows.length > 0 && (
          <Link href={keep(`/applications${filterQuery(viewFilters)}`, !expand)} className="text-sm underline underline-offset-4 hover:text-clay-deep">
            {expand ? "Collapse all" : "Expand all"}
          </Link>
        )}
      </div>

      {rows.length === 0 && !errorMessage && <p className="text-ink/60">Nothing here.</p>}

      <ul className="space-y-4">
        {rows.map((a) => {
          const wa = whatsappLink(a.phone);
          const reply = (a.status in REPLIES ? a.status : null) as ReplyKind | null;
          const prefs = preferenceEntries(a);
          const links = (
            [
              ["Resume", safeHttpUrl(a.resume_url)],
              ["GitHub", safeHttpUrl(a.github_url)],
              ["LinkedIn", safeHttpUrl(a.linkedin_url)],
              ["Portfolio", safeHttpUrl(a.portfolio_url)],
            ] as [string, string | null][]
          ).filter((pair): pair is [string, string] => Boolean(pair[1]));
          const ans2 = singleAnswer(a.team_2_answer);
          const ans3 = singleAnswer(a.team_3_answer);
          const primaryAnswers = teamAnswers(a);

          return (
            <li key={a.id} id={`a-${a.id}`} className="border-2 border-ink">
              {/* native <details>: folds with no client code, and keeps its open state when a step is saved */}
              <details open={expand || undefined} className="group">
                <summary className="cursor-pointer list-none p-4 transition-colors hover:bg-ink/[0.03] [&::-webkit-details-marker]:hidden">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="flex flex-wrap items-center gap-3 text-lg font-semibold">
                      {a.name}
                      <span className={`px-2 py-0.5 font-mono text-[11px] font-normal uppercase tracking-wider ${tone[a.status] ?? "bg-ink/10"}`}>
                        {STATUS_LABEL[a.status as keyof typeof STATUS_LABEL] ?? a.status}
                      </span>
                    </p>
                    <p className={label}>
                      {when(a.created_at)} IST
                      {a.intake && a.intake !== CURRENT_INTAKE ? ` · intake ${a.intake}` : ""}
                    </p>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-ink/70">
                      <span>
                        {a.reg_no} · {a.department} · {a.year}
                      </span>
                      {prefs.map((p) => {
                        const hit = filters.team !== "all" && p.team === filters.team && (filters.pref === "all" || filters.pref === p.rank);
                        return (
                          <span
                            key={p.rank}
                            className={
                              hit
                                ? "bg-clay px-2 py-0.5 font-mono text-xs font-medium text-ink"
                                : "border border-ink/30 px-2 py-0.5 font-mono text-xs text-ink/80"
                            }
                          >
                            {p.label}: {p.team}
                          </span>
                        );
                      })}
                    </div>
                    <span className="font-mono text-xs uppercase tracking-wider text-ink/60 group-hover:text-clay-deep">
                      <span className="group-open:hidden">Read application</span>
                      <span className="hidden group-open:inline">Fold</span>{" "}
                      <span aria-hidden className="inline-block transition-transform group-open:rotate-180">
                        ▾
                      </span>
                    </span>
                  </div>
                </summary>

                <div className="px-4 pb-4">
                  <p className="text-sm text-ink/70">
                    <a className="underline underline-offset-2" href={`mailto:${a.email}`}>{a.email}</a>
                    {a.phone && (
                      <>
                        {" "}· <a className="underline underline-offset-2" href={`tel:${a.phone.replace(/[^\d+]/g, "")}`}>{a.phone}</a>
                      </>
                    )}
                    {wa && (
                      <>
                        {" "}·{" "}
                        <a className="underline underline-offset-2" href={wa} target="_blank" rel="noopener noreferrer">
                          WhatsApp
                        </a>
                      </>
                    )}
                  </p>

                  {links.length > 0 && (
                    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                      {links.map(([title, href]) => (
                        <a key={title} href={href} target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-2 hover:text-clay-deep">
                          {title} ↗
                        </a>
                      ))}
                    </p>
                  )}

                  <div className="mt-3 grid gap-3 text-sm md:grid-cols-[12rem_minmax(0,1fr)]">
                    <PrefSection
                      heading={`1st preference · ${a.team ?? "Team"}`}
                      tools={a.tools}
                      answers={primaryAnswers}
                    />
                    {a.team_2 && (
                      <PrefSection
                        heading={`2nd preference · ${a.team_2}`}
                        tools={a.team_2_tools}
                        answers={ans2 ? [ans2] : []}
                      />
                    )}
                    {a.team_3 && (
                      <PrefSection
                        heading={`3rd preference · ${a.team_3}`}
                        tools={a.team_3_tools}
                        answers={ans3 ? [ans3] : []}
                      />
                    )}

                    {a.other_club !== null && a.other_club !== undefined && (
                      <div className="contents">
                        <p className={label}>Other clubs</p>
                        {a.other_club ? (
                          <div className="min-w-0 space-y-1.5 border-l-2 border-ink/15 pl-3">
                            <p className="[overflow-wrap:anywhere]">
                              <span className="font-medium">{a.other_club_name}</span>
                              {a.other_club_role ? ` · ${a.other_club_role}` : ""}
                            </p>
                            {a.other_club_work && (
                              <p className="whitespace-pre-wrap text-ink/80 [overflow-wrap:anywhere]">
                                <span className="font-medium text-ink">Projects / events:</span> {a.other_club_work}
                              </p>
                            )}
                            {a.other_club_learnings && (
                              <p className="whitespace-pre-wrap text-ink/80 [overflow-wrap:anywhere]">
                                <span className="font-medium text-ink">Learnings:</span> {a.other_club_learnings}
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className="text-ink/60">No</p>
                        )}
                      </div>
                    )}

                    {(
                      [
                        ["Wants to build or learn", a.build],
                        ["Why they want to join", a.why],
                        ["Short task", a.task],
                        // older applications asked for a level and tracks instead
                        ["Level (old form)", a.level ? `${a.level}${a.tracks?.length ? ` · ${a.tracks.join(", ")}` : ""}` : null],
                      ] as const
                    ).map(([k, v]) =>
                      v ? (
                        <div key={k} className="contents">
                          <p className={label}>{k}</p>
                          <p className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{v}</p>
                        </div>
                      ) : null,
                    )}
                  </div>
                </div>
              </details>

              {/* the step row stays out of the fold, so a quick triage needs no opening */}
              {triage ? (
                <form action={setStatusAction} className="mx-4 mb-4 flex flex-wrap items-end gap-3 border-t-2 border-ink/10 pt-4">
                  <input type="hidden" name="table" value="applications" />
                  <input type="hidden" name="id" value={a.id} />
                  {/* key remounts the select when status changes; otherwise React 19's post-action form.reset() reverts defaultValue to the mount value */}
                  <label className="block">
                    <span className={label}>Step</span>
                    <select key={a.status} name="status" defaultValue={a.status} className="mt-1 block h-10 border-2 border-ink bg-paper px-2">
                      {APP_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {STATUS_LABEL[s]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block min-w-48 flex-1">
                    <span className={label}>Notes (only the board sees these)</span>
                    <input name="notes" defaultValue={a.notes ?? ""} maxLength={500} className="mt-1 block h-10 w-full border-2 border-ink bg-paper px-2" />
                  </label>
                  <button type="submit" className="h-10 bg-ink px-4 text-sm font-medium text-paper transition-colors hover:bg-clay-deep">
                    Save
                  </button>
                  {reply && (
                    <a
                      href={replyMailto(reply, a)}
                      className="inline-flex h-10 items-center border-2 border-ink px-4 text-sm font-medium transition-colors hover:bg-ink hover:text-paper"
                    >
                      Draft the {REPLIES[reply].label.toLowerCase()}
                    </a>
                  )}
                  <Link href={`/activity?entity=applications&id=${a.id}`} className="inline-flex h-10 items-center text-sm underline underline-offset-4 hover:text-clay-deep">
                    History
                  </Link>
                </form>
              ) : (
                <p className="mx-4 mb-4 border-t-2 border-ink/10 pt-4 text-sm text-ink/60">
                  Step: <strong>{STATUS_LABEL[a.status as keyof typeof STATUS_LABEL] ?? a.status}</strong>
                  {a.notes ? <> · {a.notes}</> : null}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
