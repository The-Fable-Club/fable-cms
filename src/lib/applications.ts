// Recruitment applications: the review steps, the screen's filters and the reply drafts.
// Pure, so it is tested without a database (tests/applications.test.ts).

/** The steps an application moves through, in order. The database allows exactly these (migration 0008). */
export const APP_STATUSES = ["new", "reviewed", "shortlisted", "accepted", "rejected"] as const;
export type AppStatus = (typeof APP_STATUSES)[number];
export const STATUS_LABEL: Record<AppStatus, string> = {
  new: "New",
  reviewed: "Reviewed",
  shortlisted: "Invited to chat",
  accepted: "Accepted",
  rejected: "Not selected",
};

/** The core departments (1st preference on /join; fable-site src/lib/submissions.ts). */
export const DEPARTMENTS = ["Web Development", "Agentic AI", "Cloud DevOps & Security", "Operations", "Finance", "Creative & Communications"] as const;

/** All teams applicants can pick across 2nd/3rd preferences and CMS filters. */
export const TEAMS = [...DEPARTMENTS, "Not sure yet"] as const;

/** Preference rank filter in the CMS (all = 1st, 2nd or 3rd; 1/2/3 = that preference only). */
export const PREF_RANKS = ["all", "1", "2", "3"] as const;
export type PrefRank = (typeof PREF_RANKS)[number];
export const PREF_LABEL: Record<PrefRank, string> = {
  all: "1st, 2nd or 3rd",
  "1": "1st choice only",
  "2": "2nd choice only",
  "3": "3rd choice only",
};

/** The intake the site files new applications under (fable-site content/club.json, recruitment.intake). */
export const CURRENT_INTAKE = "2026-27";
export const CLUB_EMAIL = "contact@thefableclub.com";

export type TeamAnswer = { q: string; a: string };

export type Application = {
  id: number;
  created_at: string;
  intake: string | null;
  name: string;
  reg_no: string;
  email: string;
  phone: string | null;
  department: string;
  year: string;
  team: string | null;
  team_2?: string | null;
  team_3?: string | null;
  tools?: string | null;
  team_2_tools?: string | null;
  team_2_answer?: TeamAnswer | null;
  team_3_tools?: string | null;
  team_3_answer?: TeamAnswer | null;
  resume_url?: string | null;
  github_url?: string | null;
  linkedin_url?: string | null;
  portfolio_url?: string | null;
  other_club?: boolean | null;
  other_club_name?: string | null;
  other_club_role?: string | null;
  other_club_work?: string | null;
  other_club_learnings?: string | null;
  build: string | null;
  why: string;
  task: string | null;
  /** The team-specific questions and what they said (migration 0016; fable-site content/teams.json). */
  answers?: TeamAnswer[] | null;
  level?: string | null;
  tracks?: string[] | null;
  status: string;
  notes: string | null;
};

const isTeamAnswer = (x: unknown): x is TeamAnswer =>
  Boolean(x && typeof x === "object" && typeof (x as TeamAnswer).q === "string" && typeof (x as TeamAnswer).a === "string");

/** The team answers, ignoring anything that isn't a {q, a} pair (the column is written by the public form). */
export function teamAnswers(a: Pick<Application, "answers">): TeamAnswer[] {
  return Array.isArray(a.answers) ? a.answers.filter(isTeamAnswer) : [];
}

/** One {q, a} answer (used for 2nd/3rd preference department questions). */
export function singleAnswer(v: unknown): TeamAnswer | null {
  return isTeamAnswer(v) ? { q: v.q, a: v.a } : null;
}

/** The answers as one block of text, for the CSV export. */
export function answersText(a: Pick<Application, "answers">): string {
  return teamAnswers(a)
    .map((x) => `${x.q}\n${x.a}`)
    .join("\n\n");
}

/** One {q, a} answer as plain text, for the CSV export. */
export function singleAnswerText(v: unknown): string {
  const ans = singleAnswer(v);
  return ans ? `${ans.q}\n${ans.a}` : "";
}

/** Only http/https URLs become clickable links in the CMS (defends against stored javascript:/data: links). */
export function safeHttpUrl(u: string | null | undefined): string | null {
  const s = u?.trim();
  if (!s) return null;
  try {
    const parsed = new URL(s);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export type PreferenceEntry = { rank: "1" | "2" | "3"; label: string; team: string };

/** Ordered preferences present on an application row. */
export function preferenceEntries(a: Pick<Application, "team" | "team_2" | "team_3">): PreferenceEntry[] {
  const out: PreferenceEntry[] = [];
  if (a.team) out.push({ rank: "1", label: "1st", team: a.team });
  if (a.team_2) out.push({ rank: "2", label: "2nd", team: a.team_2 });
  if (a.team_3) out.push({ rank: "3", label: "3rd", team: a.team_3 });
  return out;
}

export type AppFilters = { status: AppStatus | "all"; team: string | "all"; pref: PrefRank; intake: string | "all"; q: string };

const isStatus = (s: string): s is AppStatus => (APP_STATUSES as readonly string[]).includes(s);
const isPref = (s: string): s is PrefRank => (PREF_RANKS as readonly string[]).includes(s);

/** Read the filters from the address bar, ignoring anything unexpected. Defaults: everyone in the current intake. */
export function parseFilters(p: { status?: string; team?: string; pref?: string; intake?: string; q?: string }): AppFilters {
  const status = p.status && isStatus(p.status) ? p.status : "all";
  const team = p.team && (TEAMS as readonly string[]).includes(p.team) ? p.team : "all";
  const pref = p.pref && isPref(p.pref) ? p.pref : "all";
  const intake = p.intake === "all" ? "all" : p.intake && /^[A-Za-z0-9-]{1,40}$/.test(p.intake) ? p.intake : CURRENT_INTAKE;
  const q = (p.q ?? "").trim().slice(0, 80);
  return { status, team, pref, intake, q };
}

export function matches(a: Application, f: AppFilters, opts: { ignoreStatus?: boolean } = {}): boolean {
  if (!opts.ignoreStatus && f.status !== "all" && a.status !== f.status) return false;
  if (f.team !== "all") {
    if (f.pref === "1" && a.team !== f.team) return false;
    if (f.pref === "2" && a.team_2 !== f.team) return false;
    if (f.pref === "3" && a.team_3 !== f.team) return false;
    if (f.pref === "all" && a.team !== f.team && a.team_2 !== f.team && a.team_3 !== f.team) return false;
  }
  if (f.intake !== "all" && a.intake !== f.intake) return false;
  if (f.q) {
    const needle = f.q.toLowerCase();
    if (![a.name, a.reg_no, a.email, a.department].some((v) => v?.toLowerCase().includes(needle))) return false;
  }
  return true;
}

/** How many applications sit at each step (for the filter chips), counting only what the other filters let through. */
export function countByStatus(rows: Application[], f: AppFilters): Record<AppStatus | "all", number> {
  const out = { all: 0, new: 0, reviewed: 0, shortlisted: 0, accepted: 0, rejected: 0 };
  for (const r of rows) {
    if (!matches(r, f, { ignoreStatus: true })) continue;
    out.all++;
    if (isStatus(r.status)) out[r.status]++;
  }
  return out;
}

/** The address-bar query for a set of filters (default values left out). */
export function filterQuery(f: AppFilters, change: Partial<AppFilters> = {}): string {
  const n = { ...f, ...change };
  const p = new URLSearchParams();
  if (n.status !== "all") p.set("status", n.status);
  if (n.team !== "all") p.set("team", n.team);
  if (n.pref !== "all") p.set("pref", n.pref);
  if (n.intake !== CURRENT_INTAKE) p.set("intake", n.intake);
  if (n.q) p.set("q", n.q);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** A WhatsApp chat link for an Indian mobile number as people type it ("98765 43210", "+91-98765-43210"). */
export function whatsappLink(phone: string | null): string | null {
  if (!phone) return null;
  let d = phone.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d.length >= 11 && d.length <= 15 ? `https://wa.me/${d}` : null;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** Reply drafts for each decision. They open in the editor's own mail app, copied to the club mailbox. */
export const REPLIES = {
  shortlisted: {
    label: "Invite to a chat",
    subject: "The Fable Club: a short chat about your application",
    body: (a: Application) =>
      `Hi ${firstName(a.name)},\n\nThanks for applying to The Fable Club. We enjoyed reading your answers and would like to have a short chat with you, about 10 minutes.\n\nPlease reply with two or three times that suit you this week.\n\nThe Fable Club core board`,
  },
  accepted: {
    label: "Welcome email",
    subject: "Welcome to The Fable Club",
    body: (a: Application) =>
      `Hi ${firstName(a.name)},\n\nGood news: you are in. Welcome to The Fable Club!\n\nWe will send the details of the first session soon. Until then, reply to this email if you have any questions.\n\nThe Fable Club core board`,
  },
  rejected: {
    label: "Not-selected email",
    subject: "Your application to The Fable Club",
    body: (a: Application) =>
      `Hi ${firstName(a.name)},\n\nThank you for applying to The Fable Club and for the time you put into your answers. After reading every application, we are not able to offer you a place in this intake.\n\nWe hope to see you at our events.\n\nThe Fable Club core board`,
  },
} as const;
export type ReplyKind = keyof typeof REPLIES;

/** The alert the club mailbox gets for each new application (sent by /api/hooks/new-application). */
export function newApplicationMail(a: Application, cmsUrl = "https://cms.thefableclub.com"): { subject: string; text: string } {
  const line = (label: string, v: string | null | undefined) => (v ? `${label}: ${v}` : null);
  const ans2 = singleAnswer(a.team_2_answer);
  const ans3 = singleAnswer(a.team_3_answer);
  const text = [
    `${a.name} applied to The Fable Club${a.intake ? ` (${a.intake} intake)` : ""}.`,
    "",
    line("Reg. no.", a.reg_no),
    line("Email", a.email),
    line("Phone", a.phone),
    line("Department", a.department),
    line("Year", a.year),
    line(a.team_2 || a.team_3 ? "1st preference" : "Team", a.team),
    line("2nd preference", a.team_2),
    line("3rd preference", a.team_3),
    line("Resume", a.resume_url),
    line("GitHub", a.github_url),
    line("LinkedIn", a.linkedin_url),
    line("Portfolio", a.portfolio_url),
    "",
    line("Tools (1st pref.)", a.tools),
    line("What they want to build", a.build),
    "",
    ...teamAnswers(a).flatMap((x) => [`${x.q}\n${x.a}`, ""]),
    a.team_2 && (a.team_2_tools || ans2) ? `2nd preference (${a.team_2}):` : null,
    line("Tools", a.team_2_tools),
    ans2 ? `${ans2.q}\n${ans2.a}` : null,
    "",
    a.team_3 && (a.team_3_tools || ans3) ? `3rd preference (${a.team_3}):` : null,
    line("Tools", a.team_3_tools),
    ans3 ? `${ans3.q}\n${ans3.a}` : null,
    "",
    line("Why they want to join", a.why),
    "",
    a.other_club === false
      ? "Other clubs: No"
      : a.other_club === true
        ? [
            "Other clubs: Yes",
            line("Club(s)", a.other_club_name),
            line("Role", a.other_club_role),
            line("Projects / events", a.other_club_work),
            line("Learnings", a.other_club_learnings),
          ]
            .filter(Boolean)
            .join("\n")
        : null,
    "",
    line("Short task", a.task),
    "",
    `Open it in the CMS: ${cmsUrl}/applications${filterQuery({ status: "all", team: "all", pref: "all", intake: a.intake ?? "all", q: a.reg_no })}`,
  ]
    .filter((l) => l !== null)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n"); // a section with nothing in it leaves no gap
  return { subject: `New application: ${a.name}${a.team ? ` (${a.team})` : ""}`, text };
}

export function replyMailto(kind: ReplyKind, a: Application): string {
  const r = REPLIES[kind];
  const q = new URLSearchParams({ cc: CLUB_EMAIL, subject: r.subject, body: r.body(a) });
  // mail apps expect %20, not "+", for spaces
  return `mailto:${encodeURIComponent(a.email)}?${q.toString().replace(/\+/g, "%20")}`;
}
