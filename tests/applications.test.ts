import { describe, expect, it } from "vitest";
import {
  APP_STATUSES,
  CURRENT_INTAKE,
  countByStatus,
  filterQuery,
  matches,
  newApplicationMail,
  parseFilters,
  preferenceEntries,
  replyMailto,
  answersText,
  safeHttpUrl,
  singleAnswer,
  singleAnswerText,
  teamAnswers,
  whatsappLink,
  type Application,
} from "@/lib/applications";
import { INBOXES } from "@/lib/inbox";

const a = (o: Partial<Application> = {}): Application => ({
  id: 1,
  created_at: "2026-11-02T10:00:00Z",
  intake: CURRENT_INTAKE,
  name: "Ada Lovelace",
  reg_no: "25BCE1234",
  email: "ada.lovelace2025@vitstudent.ac.in",
  phone: "98765 43210",
  department: "B.Tech CSE",
  year: "2nd",
  team: "Agentic AI",
  team_2: "Web Development",
  team_3: "Cloud DevOps & Security",
  tools: "Python, Claude Code",
  team_2_tools: "React, Next.js",
  team_2_answer: { q: "Built a site?", a: "Yes, I built a club portal with Next.js." },
  team_3_tools: "Docker, Linux",
  team_3_answer: { q: "Deployed anything?", a: "Yes, deployed containers on a Linux VPS." },
  resume_url: "https://drive.google.com/file/d/123",
  github_url: "https://github.com/adalovelace",
  linkedin_url: "https://linkedin.com/in/adalovelace",
  portfolio_url: "https://adalovelace.example",
  other_club: false,
  build: "An agent",
  why: "Because",
  task: "An answer",
  status: "new",
  notes: null,
  ...o,
});

describe("statuses and columns", () => {
  it("the inbox, the status action and the CSV use the same steps", () => {
    expect([...INBOXES.applications.statuses]).toEqual([...APP_STATUSES]);
  });
  it("the CSV columns include preferences, tools, links and other-club fields", () => {
    expect(INBOXES.applications.columns).toEqual(
      expect.arrayContaining([
        "team",
        "team_2",
        "team_3",
        "tools",
        "team_2_tools",
        "team_2_answer",
        "team_3_tools",
        "team_3_answer",
        "resume_url",
        "github_url",
        "linkedin_url",
        "portfolio_url",
        "other_club",
        "other_club_name",
        "other_club_role",
        "other_club_work",
        "other_club_learnings",
      ]),
    );
  });
});

describe("parseFilters", () => {
  it("defaults to everyone in the current intake and any preference rank", () => {
    expect(parseFilters({})).toEqual({ status: "all", team: "all", pref: "all", intake: CURRENT_INTAKE, q: "" });
  });
  it("ignores unknown values (including old team names)", () => {
    expect(parseFilters({ status: "hired", team: "Projects", pref: "4", intake: "x; drop table" })).toEqual({
      status: "all",
      team: "all",
      pref: "all",
      intake: CURRENT_INTAKE,
      q: "",
    });
  });
  it("keeps known values and trims the search", () => {
    expect(parseFilters({ status: "shortlisted", team: "Cloud DevOps & Security", pref: "2", intake: "all", q: "  ada " })).toEqual({
      status: "shortlisted",
      team: "Cloud DevOps & Security",
      pref: "2",
      intake: "all",
      q: "ada",
    });
  });
});

describe("matches, preference rank and counts", () => {
  const rows = [
    a({ id: 1, team: "Agentic AI", team_2: "Web Development", team_3: "Finance" }),
    a({ id: 2, status: "accepted", team: "Finance", team_2: "Agentic AI", team_3: null }),
    a({ id: 3, intake: "pre-launch", team: "Web Development", team_2: "Operations", team_3: "Agentic AI" }),
    a({ id: 4, name: "Grace Hopper", reg_no: "24MIS0001", team: "Operations", team_2: "Cloud DevOps & Security", team_3: "Agentic AI" }),
  ];
  it("filters by team across 1st, 2nd or 3rd preference, or narrows to a specific rank", () => {
    const f = parseFilters({});
    expect(rows.filter((r) => matches(r, f)).map((r) => r.id)).toEqual([1, 2, 4]);
    expect(rows.filter((r) => matches(r, { ...f, team: "Agentic AI", pref: "all" })).map((r) => r.id)).toEqual([1, 2, 4]);
    expect(rows.filter((r) => matches(r, { ...f, team: "Agentic AI", pref: "1" })).map((r) => r.id)).toEqual([1]);
    expect(rows.filter((r) => matches(r, { ...f, team: "Agentic AI", pref: "2" })).map((r) => r.id)).toEqual([2]);
    expect(rows.filter((r) => matches(r, { ...f, team: "Agentic AI", pref: "3" })).map((r) => r.id)).toEqual([4]);
    expect(rows.filter((r) => matches(r, { ...f, q: "24mis" })).map((r) => r.id)).toEqual([4]);
    expect(rows.filter((r) => matches(r, { ...f, intake: "all" })).length).toBe(4);
  });
  it("counts each step within the other filters", () => {
    const c = countByStatus(rows, parseFilters({ status: "accepted", team: "Agentic AI" }));
    expect(c).toMatchObject({ all: 3, new: 2, accepted: 1, shortlisted: 0 });
  });
  it("builds short links back to a filter", () => {
    const f = parseFilters({});
    expect(filterQuery(f)).toBe("");
    expect(filterQuery(f, { status: "accepted", team: "Agentic AI", pref: "2", q: "a b" })).toBe("?status=accepted&team=Agentic+AI&pref=2&q=a+b");
    expect(filterQuery(f, { intake: "all" })).toBe("?intake=all");
  });
});

describe("preferenceEntries and URL safety", () => {
  it("lists ordered non-empty preferences", () => {
    expect(preferenceEntries({ team: "Web Development", team_2: "Agentic AI", team_3: null })).toEqual([
      { rank: "1", label: "1st", team: "Web Development" },
      { rank: "2", label: "2nd", team: "Agentic AI" },
    ]);
  });
  it("allows only http/https links", () => {
    expect(safeHttpUrl("https://github.com/ada")).toBe("https://github.com/ada");
    expect(safeHttpUrl("http://example.com")).toBe("http://example.com/");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,hi")).toBeNull();
    expect(safeHttpUrl("not a url")).toBeNull();
    expect(safeHttpUrl("")).toBeNull();
  });
});

describe("whatsappLink", () => {
  it("handles the ways people type Indian numbers", () => {
    expect(whatsappLink("98765 43210")).toBe("https://wa.me/919876543210");
    expect(whatsappLink("+91-98765-43210")).toBe("https://wa.me/919876543210");
    expect(whatsappLink("098765 43210")).toBe("https://wa.me/919876543210");
    expect(whatsappLink("12345")).toBeNull();
    expect(whatsappLink(null)).toBeNull();
  });
});

describe("replyMailto", () => {
  it("addresses the applicant, copies the club and greets them by first name", () => {
    const m = replyMailto("shortlisted", a());
    expect(m.startsWith("mailto:ada.lovelace2025%40vitstudent.ac.in?")).toBe(true);
    const q = new URLSearchParams(m.split("?")[1]);
    expect(q.get("cc")).toBe("contact@thefableclub.com");
    expect(q.get("body")).toMatch(/^Hi Ada,/);
    expect(m).not.toContain("+");
  });
});

describe("newApplicationMail", () => {
  it("names the applicant and preferences, lists tools, links, answers and other clubs", () => {
    const m = newApplicationMail(
      a({
        team: "Agentic AI",
        team_2: "Web Development",
        team_3: null,
        team_3_tools: null,
        team_3_answer: null,
        other_club: true,
        other_club_name: "Robotics Club",
        other_club_role: "Technical Member",
        other_club_work: "Built a line-follower bot for Technovit.",
        other_club_learnings: "Learned hardware debugging under deadlines.",
        phone: "98765 43210",
        build: "A timetable bot",
        task: "Summarise notes",
      }),
    );
    expect(m.subject).toBe("New application: Ada Lovelace (Agentic AI)");
    expect(m.text).toContain("Reg. no.: 25BCE1234");
    expect(m.text).toContain("1st preference: Agentic AI");
    expect(m.text).toContain("2nd preference: Web Development");
    expect(m.text).toContain("GitHub: https://github.com/adalovelace");
    expect(m.text).toContain("Tools (1st pref.): Python, Claude Code");
    expect(m.text).toContain("2nd preference (Web Development):");
    expect(m.text).toContain("Other clubs: Yes\nClub(s): Robotics Club");
    expect(m.text).toContain("Short task: Summarise notes");
    expect(m.text).toContain("https://cms.thefableclub.com/applications?q=25BCE1234");
    expect(m.text).not.toMatch(/\n{3,}/);
  });

  it("includes the team-specific questions with their answers (migration 0016)", () => {
    const m = newApplicationMail(a({ build: null, answers: [{ q: "Pitch a project.", a: "A notes agent." }] }));
    expect(m.text).toContain("Pitch a project.\nA notes agent.");
    expect(m.text).not.toMatch(/\n{3,}/);
  });

  it("leaves out optional fields that are empty", () => {
    const m = newApplicationMail(
      a({
        team: null,
        team_2: null,
        team_3: null,
        tools: null,
        team_2_tools: null,
        team_2_answer: null,
        team_3_tools: null,
        team_3_answer: null,
        resume_url: null,
        github_url: null,
        linkedin_url: null,
        portfolio_url: null,
        other_club: null,
        phone: null,
        build: null,
        task: null,
      }),
    );
    expect(m.subject).toBe("New application: Ada Lovelace");
    expect(m.text).not.toContain("Phone:");
    expect(m.text).not.toContain("GitHub:");
    expect(m.text).not.toContain("Other clubs:");
    expect(m.text).not.toContain("Short task");
    expect(m.text).not.toMatch(/\n{3,}/);
  });
});

describe("team answers", () => {
  it("keep only well-formed {q, a} pairs, since the public form writes the column", () => {
    const bad = [{ q: "Q1", a: "A1" }, { q: 2, a: "x" }, null, "text", { q: "Q2", a: "A2" }] as unknown as { q: string; a: string }[];
    expect(teamAnswers({ answers: bad })).toEqual([{ q: "Q1", a: "A1" }, { q: "Q2", a: "A2" }]);
    expect(teamAnswers({ answers: null })).toEqual([]);
    expect(teamAnswers({ answers: { q: "x" } as unknown as [] })).toEqual([]);
  });
  it("read as plain text in the CSV", () => {
    expect(answersText({ answers: [{ q: "Q1", a: "A1" }, { q: "Q2", a: "A2" }] })).toBe("Q1\nA1\n\nQ2\nA2");
    expect(answersText({})).toBe("");
    expect(singleAnswer({ q: "Q", a: "A" })).toEqual({ q: "Q", a: "A" });
    expect(singleAnswer({ q: 1 })).toBeNull();
    expect(singleAnswerText({ q: "Q", a: "A" })).toBe("Q\nA");
    expect(singleAnswerText(null)).toBe("");
  });
});
