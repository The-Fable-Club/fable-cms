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
  canOpenToClaim,
  canReleaseTask,
  canReopenTask,
  canShowInterest,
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
  is_claimable: true,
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
    const privateOps = task({ department: "Operations", assignee: "ops-mem", status: "in_progress", is_claimable: false, created_by: "ops-lead" });
    const doneOps = task({ department: "Operations", assignee: "ops-mem", status: "done", is_claimable: false, ever_assignees: ["ops-mem"] });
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
    const assignedToWeb = task({ assignee: "web-mem", status: "in_progress", is_claimable: false, ever_assignees: ["web-mem"] });
    const withOpsBuddy = task({ assignee: "web-mem", buddy: "ops-mem", status: "in_progress", is_claimable: false, ever_assignees: ["web-mem"] });
    expect(canViewTask(webMem, assignedToWeb)).toBe(true);
    expect(canViewTask(opsMem, assignedToWeb)).toBe(false);
    expect(canViewTask(opsMem, withOpsBuddy)).toBe(true);
  });

  it("members see history if they were ever assigned (even removed), completed, or buddy", () => {
    const reassignedDone = task({
      status: "done",
      is_claimable: false,
      assignee: "web-mem-2",
      ever_assignees: ["web-mem", "web-mem-2"],
      buddy: "ops-mem",
    });
    const activeReassigned = { ...reassignedDone, status: "in_progress" as const };
    expect(canViewTask(webMem, reassignedDone)).toBe(true);
    expect(canViewTask(opsMem, reassignedDone)).toBe(true);
    expect(canViewTask(webMem, activeReassigned)).toBe(false);
    expect(canViewTask(opsMem, activeReassigned)).toBe(true);
  });

  it("event coordinators see all active and history tasks for their coordinated event", () => {
    const eventTask = task({ event_id: 10, department: "Operations", assignee: "ops-mem", status: "in_progress", is_claimable: false, ever_assignees: ["ops-mem"] });
    const otherEventTask = task({ event_id: 99, department: "Operations", assignee: "ops-mem", status: "in_progress", is_claimable: false, ever_assignees: ["ops-mem"] });
    expect(canViewTask(coordMem, eventTask)).toBe(true);
    expect(canViewTask(coordMem, otherEventTask)).toBe(false);
  });
});

describe("dept triage (Show Interest vs Claim) & creation permissions", () => {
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

  it("members cannot claim a dept task awaiting triage (is_claimable = false), only show interest until target dept lead opens it", () => {
    const triaged = task({ department: "Web Development", assignee: null, is_claimable: false, created_by: "ops-lead" });
    expect(canClaimTask(webMem, triaged)).toBe(false);
    expect(canShowInterest(webMem, triaged)).toBe(true);
    expect(canShowInterest(opsMem, triaged)).toBe(false);
    expect(canOpenToClaim(opsLead, triaged)).toBe(false); // Ops lead cannot open Web Dev's pool!
    expect(canOpenToClaim(webLead, triaged)).toBe(true);
    expect(canOpenToClaim(board, triaged)).toBe(true);

    const opened = { ...triaged, is_claimable: true };
    expect(canClaimTask(webMem, opened)).toBe(true);
    expect(canShowInterest(webMem, opened)).toBe(false);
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
});

describe("management, review, self-close lock, reopen & immutability", () => {
  it("dept lead manages tasks they created, unassigned own-dept tasks, or tasks assigned to own dept members (not self if created by another)", () => {
    const opsTask = task({ department: "Operations", assignee: "ops-mem", status: "in_review", is_claimable: false, created_by: "ops-lead" });
    const webCreatedOpsTask = task({ department: "Operations", assignee: "ops-mem", status: "in_review", is_claimable: false, created_by: "web-lead" });
    const openWebByBoard = task({ department: "Web Development", assignee: null, is_claimable: false, created_by: "sharann-del" });
    const webMemTaskByBoard = task({ department: "Operations", assignee: "web-mem", status: "in_review", is_claimable: false, created_by: "sharann-del" });
    const webLeadTaskByBoard = task({ department: "Web Development", assignee: "web-lead", status: "in_review", is_claimable: false, created_by: "sharann-del" });
    const webLeadSelfTask = task({ department: "Web Development", assignee: "web-lead", status: "in_review", is_claimable: false, created_by: "web-lead" });

    expect(canManageTask(webLead, opsTask, profiles)).toBe(false);
    expect(canManageTask(webLead, webCreatedOpsTask, profiles)).toBe(true);
    expect(canManageTask(webLead, openWebByBoard, profiles)).toBe(true);
    expect(canManageTask(webLead, webMemTaskByBoard, profiles)).toBe(true);
    // Dept lead CANNOT manage/close a task assigned to THEM by someone else!
    expect(canManageTask(webLead, webLeadTaskByBoard, profiles)).toBe(false);
    expect(allowedReviewDecisions(webLead, webLeadTaskByBoard, profiles)).toEqual([]);
    // Self-assigned task created by self IS closable.
    expect(canManageTask(webLead, webLeadSelfTask, profiles)).toBe(true);

    expect(canManageTask(board, opsTask, profiles)).toBe(true);
    expect(canAssignOnTask(webLead, opsTask, "web-mem", profiles).ok).toBe(false);
  });

  it("event coordinator manages/closes ANY task on their event (even assigned to themselves), zero outside their event", () => {
    const evTask = task({ event_id: 10, department: "Operations", assignee: "ops-mem", status: "in_review", is_claimable: false, created_by: "ops-lead" });
    const evCoordOwnTask = task({ event_id: 10, department: "Operations", assignee: "coord-mem", status: "in_review", is_claimable: false, created_by: "ops-lead" });
    expect(canManageTask(coordMem, evTask, profiles)).toBe(true);
    expect(canManageTask(coordMem, evCoordOwnTask, profiles)).toBe(true);
    expect(canManageTask(opsLead, evTask, profiles)).toBe(true);
    expect(canManageTask(board, evTask, profiles)).toBe(true);
    expect(canManageTask(webLead, evTask, profiles)).toBe(false);
  });

  it("blocks changing task buddy when assigned by someone else (unless event coordinator), allows on self-assigned", () => {
    const assignedByBoard = task({ assignee: "web-lead", created_by: "sharann-del", buddy: "ops-mem", status: "in_progress", is_claimable: false });
    const selfAssigned = task({ assignee: "web-lead", created_by: "web-lead", buddy: null, status: "in_progress", is_claimable: false });
    const coordAssigned = task({ event_id: 10, assignee: "coord-mem", created_by: "sharann-del", buddy: null, status: "in_progress", is_claimable: false });
    expect(canChangeBuddy(webLead, assignedByBoard)).toBe(false);
    expect(canChangeBuddy(board, assignedByBoard)).toBe(true);
    expect(canChangeBuddy(webLead, selfAssigned)).toBe(true);
    expect(canChangeBuddy(coordMem, coordAssigned)).toBe(true);
  });

  it("assignee submits for review & self-releases; buddy can only note", () => {
    const mine = task({ assignee: "web-mem", buddy: "ops-mem", status: "in_progress", is_claimable: false });
    expect(canSubmitForReview(webMem, mine)).toBe(true);
    expect(canReleaseTask(webMem, mine)).toBe(true);
    expect(canSubmitForReview(opsMem, mine)).toBe(false);
    expect(canReleaseTask(opsMem, mine)).toBe(false);
    expect(canAddTaskNote(opsMem, mine, profiles)).toBe(true);
    expect(allowedReviewDecisions(opsMem, mine, profiles)).toEqual([]);
  });

  it("done is permanently immutable; cancelled can be reopened by creator, closer, board, target dept lead, or coordinator", () => {
    const done = task({ assignee: "web-mem", status: "done", is_claimable: false });
    for (const actor of [board, webLead, coordMem, webMem]) {
      expect(canManageTask(actor, done, profiles)).toBe(false);
      expect(allowedReviewDecisions(actor, done, profiles)).toEqual([]);
      expect(canAddTaskNote(actor, done, profiles)).toBe(false);
    }

    const cancelled = task({
      department: "Web Development",
      assignee: "ops-mem",
      created_by: "sharann-del",
      completed_by: "web-lead",
      status: "cancelled",
      is_claimable: false,
      event_id: 10,
    });
    expect(canReopenTask(board, cancelled, profiles)).toBe(true);
    expect(canReopenTask(webLead, cancelled, profiles)).toBe(true); // closer AND task.department match
    expect(canReopenTask(opsLead, cancelled, profiles)).toBe(true); // assignee (ops-mem) is in Operations
    expect(canReopenTask(coordMem, cancelled, profiles)).toBe(true); // coordinator of event 10
    expect(canReopenTask(webMem, cancelled, profiles)).toBe(false);
    expect(allowedReviewDecisions(board, cancelled, profiles)).toEqual(["reopen"]);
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

  it("includes both claimable tasks and Show Interest triage tasks in pool tab", () => {
    const triaged = task({ id: 7, department: "Web Development", assignee: null, is_claimable: false });
    const filters = parseTaskFilters({ tab: "pool" }, webMem);
    expect(tasksForTab([triaged], webMem, filters, profiles).map((t) => t.id)).toEqual([7]);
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
    n.set("body", "Checked in");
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
