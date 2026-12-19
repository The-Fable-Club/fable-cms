import { describe, expect, it } from "vitest";
import {
  allowedReviewDecisions,
  assignableProfilesFor,
  canAddTaskNote,
  canAssignOnTask,
  canChangeBuddy,
  canClaimTask,
  canCreateAnyTask,
  canCreateTask,
  canManageTask,
  canReleaseTask,
  canSubmitForReview,
  canViewTask,
  hasOversightTabs,
  isOverdue,
  parseReasonNote,
  parseShortNote,
  parseSubmitReview,
  parseTaskFilters,
  parseTaskForm,
  parseTaskProfileForm,
  sortHistory,
  sortTasks,
  tasksForTab,
  type TaskActor,
  type TaskProfile,
  type TaskRow,
} from "@/lib/tasks";

const roster: TaskProfile[] = [
  { github_username: "sharann-del", display_name: "Sharann", task_role: "board", department: null },
  { github_username: "web-lead", display_name: "Web Lead", task_role: "lead", department: "Web Development" },
  { github_username: "ops-lead", display_name: "Ops Lead", task_role: "lead", department: "Operations" },
  { github_username: "web-mem", display_name: "Web Member", task_role: "member", department: "Web Development" },
  { github_username: "web-mem-2", display_name: "Web Member 2", task_role: "member", department: "Web Development" },
  { github_username: "ops-mem", display_name: "Ops Member", task_role: "member", department: "Operations" },
  { github_username: "coord-mem", display_name: "Event Coord", task_role: "member", department: "Creative & Communications" },
];
const profiles = new Map(roster.map((p) => [p.github_username, p]));

const board: TaskActor = { username: "sharann-del", taskRole: "board", department: null, coordinatedEventIds: [] };
const webLead: TaskActor = { username: "web-lead", taskRole: "lead", department: "Web Development", coordinatedEventIds: [] };
const opsLead: TaskActor = { username: "ops-lead", taskRole: "lead", department: "Operations", coordinatedEventIds: [] };
const webMem: TaskActor = { username: "web-mem", taskRole: "member", department: "Web Development", coordinatedEventIds: [] };
const opsMem: TaskActor = { username: "ops-mem", taskRole: "member", department: "Operations", coordinatedEventIds: [] };
const coordMem: TaskActor = { username: "coord-mem", taskRole: "member", department: "Creative & Communications", coordinatedEventIds: [10] };

const task = (over: Partial<TaskRow> = {}): TaskRow => ({
  id: 1,
  title: "Ship event banner",
  description: "Need banner on homepage",
  department: "Web Development",
  assignee: null,
  buddy: null,
  ever_assignees: [],
  event_id: null,
  status: "open",
  priority: "normal",
  due_date: "2026-12-25",
  review_note: null,
  review_url: null,
  created_by: "sharann-del",
  claimed_at: null,
  review_submitted_at: null,
  completed_at: null,
  completed_by: null,
  created_at: "2026-12-19T10:00:00Z",
  updated_at: "2026-12-19T10:00:00Z",
  ...over,
});

describe("visibility rules", () => {
  it("board and dept leads see all active and history tasks across the club", () => {
    const privateOps = task({ department: "Operations", assignee: "ops-mem", status: "in_progress", created_by: "ops-lead" });
    const doneOps = task({ department: "Operations", assignee: "ops-mem", status: "done", ever_assignees: ["ops-mem"] });
    for (const actor of [board, webLead, opsLead]) {
      expect(canViewTask(actor, privateOps)).toBe(true);
      expect(canViewTask(actor, doneOps)).toBe(true);
    }
  });

  it("members see club-wide open and own-dept open, never another dept's open task", () => {
    const clubOpen = task({ department: null, assignee: null });
    const webOpen = task({ department: "Web Development", assignee: null });
    const opsOpen = task({ department: "Operations", assignee: null });
    expect(canViewTask(webMem, clubOpen)).toBe(true);
    expect(canViewTask(webMem, webOpen)).toBe(true);
    expect(canViewTask(webMem, opsOpen)).toBe(false);
    expect(canViewTask(opsMem, opsOpen)).toBe(true);
    expect(canViewTask(opsMem, webOpen)).toBe(false);
  });

  it("members see assigned tasks and buddy tasks, not someone else's private active task", () => {
    const assignedToWeb = task({ assignee: "web-mem", status: "in_progress", ever_assignees: ["web-mem"] });
    const withOpsBuddy = task({ assignee: "web-mem", buddy: "ops-mem", status: "in_progress", ever_assignees: ["web-mem"] });
    expect(canViewTask(webMem, assignedToWeb)).toBe(true);
    expect(canViewTask(opsMem, assignedToWeb)).toBe(false);
    expect(canViewTask(opsMem, withOpsBuddy)).toBe(true);
  });

  it("members see history if they were ever assigned (even removed), completed, or buddy", () => {
    const reassignedDone = task({
      status: "done",
      assignee: "web-mem-2",
      ever_assignees: ["web-mem", "web-mem-2"],
      buddy: "ops-mem",
    });
    const activeReassigned = { ...reassignedDone, status: "in_progress" as const };

    // Once completed: web-mem (past assignee), web-mem-2 (completer), ops-mem (buddy) all see history.
    expect(canViewTask(webMem, reassignedDone)).toBe(true);
    expect(canViewTask(opsMem, reassignedDone)).toBe(true);
    // While still active with another owner: past assignee cannot snoop unless buddy/coordinator.
    expect(canViewTask(webMem, activeReassigned)).toBe(false);
    expect(canViewTask(opsMem, activeReassigned)).toBe(true);
  });

  it("event coordinators see all active and history tasks for their coordinated event", () => {
    const eventTask = task({ event_id: 10, department: "Operations", assignee: "ops-mem", status: "in_progress", ever_assignees: ["ops-mem"] });
    const otherEventTask = task({ event_id: 99, department: "Operations", assignee: "ops-mem", status: "in_progress", ever_assignees: ["ops-mem"] });
    expect(canViewTask(coordMem, eventTask)).toBe(true);
    expect(canViewTask(coordMem, otherEventTask)).toBe(false);
  });
});

describe("creation & assignment permissions", () => {
  it("board can create and assign anywhere", () => {
    expect(canCreateTask(board, { eventId: null, department: "Operations", assignee: "ops-mem" }, profiles).ok).toBe(true);
    expect(assignableProfilesFor(board, null, roster)).toHaveLength(roster.length);
  });

  it("dept lead can assign to self/own dept, or leave open for another dept, not force-assign another dept member", () => {
    expect(canCreateTask(webLead, { eventId: null, department: "Web Development", assignee: "web-lead" }, profiles).ok).toBe(true);
    expect(canCreateTask(webLead, { eventId: null, department: "Web Development", assignee: "web-mem" }, profiles).ok).toBe(true);
    expect(canCreateTask(webLead, { eventId: null, department: "Operations", assignee: null }, profiles).ok).toBe(true);
    expect(canCreateTask(webLead, { eventId: null, department: "Operations", assignee: "ops-mem" }, profiles).ok).toBe(false);
    expect(assignableProfilesFor(webLead, null, roster).map((p) => p.github_username).sort()).toEqual(["web-lead", "web-mem", "web-mem-2"]);
  });

  it("event coordinator can create cross-dept and assign anyone ONLY for their coordinated event", () => {
    expect(canCreateAnyTask(coordMem)).toBe(true);
    expect(canCreateAnyTask(webMem)).toBe(false);
    expect(canCreateTask(coordMem, { eventId: 10, department: "Operations", assignee: "ops-mem" }, profiles).ok).toBe(true);
    expect(canCreateTask(coordMem, { eventId: 99, department: "Operations", assignee: "ops-mem" }, profiles).ok).toBe(false);
    expect(canCreateTask(coordMem, { eventId: null, department: "Creative & Communications", assignee: "coord-mem" }, profiles).ok).toBe(false);
    expect(assignableProfilesFor(coordMem, 10, roster)).toHaveLength(roster.length);
    expect(assignableProfilesFor(coordMem, 99, roster)).toEqual([]);
  });

  it("regular member cannot create tasks", () => {
    expect(canCreateTask(webMem, { eventId: null, department: "Web Development", assignee: null }, profiles).ok).toBe(false);
  });
});

describe("management, review, claiming & immutability", () => {
  it("claiming follows dept/club-wide open rules and rejects assigned or non-open tasks", () => {
    expect(canClaimTask(webMem, task({ department: null }))).toBe(true);
    expect(canClaimTask(webMem, task({ department: "Web Development" }))).toBe(true);
    expect(canClaimTask(webMem, task({ department: "Operations" }))).toBe(false);
    expect(canClaimTask(webLead, task({ department: "Operations" }))).toBe(true);
    expect(canClaimTask(webMem, task({ status: "in_progress", assignee: "web-mem-2" }))).toBe(false);
  });

  it("lead manages tasks they created, in their dept, or assigned to their dept members — not unrelated dept tasks", () => {
    const opsTask = task({ department: "Operations", assignee: "ops-mem", status: "in_review", created_by: "ops-lead" });
    const webCreatedOpsTask = task({ department: "Operations", assignee: "ops-mem", status: "in_review", created_by: "web-lead" });
    const webDeptTask = task({ department: "Web Development", assignee: "ops-mem", status: "in_review", created_by: "ops-lead" });
    const crossAssigneeTask = task({ department: "Operations", assignee: "web-mem", status: "in_review", created_by: "ops-lead" });

    expect(canManageTask(webLead, opsTask, profiles)).toBe(false);
    expect(canManageTask(webLead, webCreatedOpsTask, profiles)).toBe(true);
    expect(canManageTask(webLead, webDeptTask, profiles)).toBe(true);
    expect(canManageTask(webLead, crossAssigneeTask, profiles)).toBe(true);
    expect(canManageTask(board, opsTask, profiles)).toBe(true);
    expect(canAssignOnTask(webLead, opsTask, "web-mem", profiles).ok).toBe(false);
  });

  it("event coordinator manages tasks on their event even in another dept", () => {
    const evTask = task({ event_id: 10, department: "Operations", assignee: "ops-mem", status: "in_review", created_by: "ops-lead" });
    expect(canManageTask(coordMem, evTask, profiles)).toBe(true);
    expect(canManageTask(opsLead, evTask, profiles)).toBe(true);
    expect(canManageTask(board, evTask, profiles)).toBe(true);
    expect(canManageTask(webLead, evTask, profiles)).toBe(false);
  });

  it("assignee can submit for review and self-release in_progress; buddy can only note", () => {
    const mine = task({ assignee: "web-mem", buddy: "ops-mem", status: "in_progress" });
    expect(canSubmitForReview(webMem, mine)).toBe(true);
    expect(canReleaseTask(webMem, mine)).toBe(true);
    expect(canSubmitForReview(opsMem, mine)).toBe(false);
    expect(canReleaseTask(opsMem, mine)).toBe(false);
    expect(canManageTask(opsMem, mine, profiles)).toBe(false);
    expect(canAddTaskNote(opsMem, mine, profiles)).toBe(true);
    expect(allowedReviewDecisions(opsMem, mine, profiles)).toEqual([]);
  });

  it("blocks changing task buddy when assigned by someone else, allows it on self-assigned tasks", () => {
    const assignedByBoard = task({ assignee: "web-lead", created_by: "sharann-del", buddy: "ops-mem", status: "in_progress" });
    const selfAssigned = task({ assignee: "web-lead", created_by: "web-lead", buddy: null, status: "in_progress" });
    expect(canChangeBuddy(webLead, assignedByBoard)).toBe(false);
    expect(canChangeBuddy(board, assignedByBoard)).toBe(true);
    expect(canChangeBuddy(webLead, selfAssigned)).toBe(true);
    expect(canChangeBuddy(webLead, { ...selfAssigned, status: "done" })).toBe(false);
  });

  it("blocks assignees (even coordinator, dept lead, or board) from approving/closing/managing a task assigned by someone else", () => {
    const coordAssignedByLead = task({ event_id: 10, department: "Operations", assignee: "coord-mem", created_by: "ops-lead", status: "in_review" });
    const leadAssignedByBoard = task({ department: "Web Development", assignee: "web-lead", created_by: "sharann-del", status: "in_review" });
    const selfAssignedLead = task({ department: "Web Development", assignee: "web-lead", created_by: "web-lead", status: "in_review" });

    expect(canManageTask(coordMem, coordAssignedByLead, profiles)).toBe(false);
    expect(allowedReviewDecisions(coordMem, coordAssignedByLead, profiles)).toEqual([]);
    expect(canManageTask(opsLead, coordAssignedByLead, profiles)).toBe(true);
    expect(canManageTask(board, coordAssignedByLead, profiles)).toBe(true);

    expect(canManageTask(webLead, leadAssignedByBoard, profiles)).toBe(false);
    expect(allowedReviewDecisions(webLead, leadAssignedByBoard, profiles)).toEqual([]);
    expect(canManageTask(board, leadAssignedByBoard, profiles)).toBe(true);

    // Self-assigned task created by self remains manageable/closable.
    expect(canManageTask(webLead, selfAssignedLead, profiles)).toBe(true);
    expect(allowedReviewDecisions(webLead, selfAssignedLead, profiles)).toContain("approve");
  });

  it("review decisions allow approve/request_changes/unassign/cancel before done; nothing after done/cancelled", () => {
    const inReview = task({ assignee: "web-mem", status: "in_review" });
    expect(allowedReviewDecisions(webLead, inReview, profiles)).toEqual(["approve", "request_changes", "unassign", "cancel"]);
    const done = task({ assignee: "web-mem", status: "done" });
    const cancelled = task({ assignee: "web-mem", status: "cancelled" });
    for (const actor of [board, webLead, coordMem, webMem]) {
      expect(canManageTask(actor, done, profiles)).toBe(false);
      expect(allowedReviewDecisions(actor, done, profiles)).toEqual([]);
      expect(canAddTaskNote(actor, done, profiles)).toBe(false);
      expect(canManageTask(actor, cancelled, profiles)).toBe(false);
    }
  });
});

describe("tabs, sorting & filters", () => {
  it("strips oversight tabs from plain members, keeps them for coordinators/leads/board", () => {
    expect(hasOversightTabs(webMem)).toBe(false);
    expect(parseTaskFilters({ tab: "all" }, webMem).tab).toBe("mine");
    expect(parseTaskFilters({ tab: "review" }, webMem).tab).toBe("mine");
    expect(parseTaskFilters({ tab: "all" }, coordMem).tab).toBe("all");
    expect(parseTaskFilters({ tab: "review" }, webLead).tab).toBe("review");
  });

  it("sorts overdue tasks first, then due date, then priority", () => {
    const tLowSoon = task({ id: 1, due_date: "2026-12-21", priority: "low" });
    const tUrgentLater = task({ id: 2, due_date: "2026-12-28", priority: "urgent" });
    const tOverdue = task({ id: 3, due_date: "2026-12-18", priority: "low" });
    const tNoDue = task({ id: 4, due_date: null, priority: "urgent" });
    expect(isOverdue(tOverdue, "2026-12-20")).toBe(true);
    expect(sortTasks([tNoDue, tUrgentLater, tLowSoon, tOverdue], "2026-12-20").map((t) => t.id)).toEqual([3, 1, 2, 4]);
    expect(sortHistory([
      task({ id: 1, status: "done", completed_at: "2026-12-10T00:00:00Z" }),
      task({ id: 2, status: "done", completed_at: "2026-12-15T00:00:00Z" }),
    ]).map((t) => t.id)).toEqual([2, 1]);
  });

  it("filters history by past assignee (ever_assignees)", () => {
    const h = task({ id: 5, status: "done", assignee: "web-mem-2", ever_assignees: ["web-mem", "web-mem-2"] });
    const filters = parseTaskFilters({ tab: "history", person: "@web-mem" }, board);
    expect(tasksForTab([h], board, filters, profiles)).toHaveLength(1);
  });
});

describe("form validation & safe URLs", () => {
  it("parses valid task forms and catches invalid values", () => {
    const f = new FormData();
    f.set("title", "Deploy staging");
    f.set("description", "Verify migrations");
    f.set("department", "Cloud DevOps & Security");
    f.set("assignee", "@web-mem");
    f.set("buddy", "");
    f.set("event_id", "10");
    f.set("priority", "high");
    f.set("due_date", "2026-12-30");
    const ok = parseTaskForm(f);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.data.assignee).toBe("web-mem");

    f.set("title", "x");
    f.set("due_date", "not-a-date");
    const bad = parseTaskForm(f);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors)).toEqual(expect.arrayContaining(["title", "due_date"]));
  });

  it("blocks javascript: URLs in review submissions and notes", () => {
    const r = new FormData();
    r.set("note", "Opened PR for the page");
    r.set("link", "javascript:alert(1)");
    expect(parseSubmitReview(r).ok).toBe(false);

    r.set("link", "https://github.com/The-Fable-Club/fable-site/pull/1");
    expect(parseSubmitReview(r).ok).toBe(true);

    const n = new FormData();
    n.set("body", "Checked in with assignee");
    n.set("link", "data:text/html,hi");
    expect(parseShortNote(n).ok).toBe(false);

    const reason = new FormData();
    reason.set("note", " ");
    expect(parseReasonNote(reason, { required: true }).ok).toBe(false);
    expect(parseReasonNote(reason, { required: false }).ok).toBe(true);
  });

  it("requires a department for Dept Leads in roster form", () => {
    const f = new FormData();
    f.set("github_username", "@web-lead");
    f.set("display_name", "Web Lead");
    f.set("task_role", "lead");
    f.set("department", "");
    expect(parseTaskProfileForm(f).ok).toBe(false);
    f.set("department", "Web Development");
    expect(parseTaskProfileForm(f).ok).toBe(true);
  });
});
