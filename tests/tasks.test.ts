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
  canDirectAssignTask,
  canImportTasks,
  canManageTask,
  canOpenToClaim,
  canReleaseTask,
  canReopenTask,
  findReopenConflictTask,
  canSeeTaskTab,
  canShowBuddyInterest,
  canShowInterest,
  canSubmitForReview,
  canSuggestCrossDept,
  canViewTask,
  countAdvancedTaskFilters,
  dashboardTaskSummary,
  defaultTaskTab,
  EMPTY_TAB_COPY,
  eventGroupFor,
  eventTasksHref,
  groupTaskEvents,
  hasOversightTabs,
  isOverdue,
  parseReasonNote,
  parseShortNote,
  parseSubmitReview,
  parseTaskFilters,
  parseTaskForm,
  parsePersonProfileForm,
  sortHistory,
  sortTasks,
  taskRoleFor,
  tasksForTab,
  type TaskActor,
  type TaskEventSummary,
  type TaskProfile,
  type TaskRow,
} from "@/lib/tasks";

const roster: TaskProfile[] = [
  { github_username: "sharann-del", display_name: "Sharann", cms_role: "owner", task_role: "board", department: "Board" },
  { github_username: "web-lead", display_name: "Web Lead", cms_role: "admin", task_role: "lead", department: "Web Development" },
  { github_username: "ops-lead", display_name: "Ops Lead", cms_role: "admin", task_role: "lead", department: "Operations" },
  { github_username: "web-mem", display_name: "Web Member", cms_role: "member", task_role: "member", department: "Web Development" },
  { github_username: "web-mem-2", display_name: "Web Member 2", cms_role: "member", task_role: "member", department: "Web Development" },
  { github_username: "ops-mem", display_name: "Ops Member", cms_role: "member", task_role: "member", department: "Operations" },
  { github_username: "coord-mem", display_name: "Event Coord", cms_role: "creator", task_role: "member", department: "Creative & Communications" },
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
  suggested_assignee: null,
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
  it("board can create and assign anywhere when club-wide, and narrows assignees when a specific dept is picked", () => {
    expect(canCreateTask(board, { eventId: null, department: "Operations", assignee: "ops-mem" }, profiles).ok).toBe(true);
    expect(assignableProfilesFor(board, null, roster)).toHaveLength(roster.length);
    // Picking Web Development excludes other depts, Board, and Sharann (Board):
    expect(assignableProfilesFor(board, null, roster, "Web Development").map((p) => p.github_username).sort()).toEqual([
      "web-lead",
      "web-mem",
      "web-mem-2",
    ]);
  });

  it("dept lead can suggest within another dept for triage, while club-wide stays scoped to self/own dept", () => {
    expect(canCreateTask(webLead, { eventId: null, department: "Web Development", assignee: "web-lead" }, profiles).ok).toBe(true);
    expect(canCreateTask(webLead, { eventId: null, department: "Web Development", assignee: "web-mem" }, profiles).ok).toBe(true);
    expect(canCreateTask(webLead, { eventId: null, department: "Operations", assignee: null }, profiles).ok).toBe(true);
    // Picking Operations as Web Lead is valid (suggestion in triage, NOT direct assignment by creator):
    expect(canSuggestCrossDept(webLead, null, "Operations")).toBe(true);
    expect(canSuggestCrossDept(opsLead, null, "Operations")).toBe(false);
    expect(canSuggestCrossDept(board, null, "Operations")).toBe(false);
    expect(canSuggestCrossDept(coordMem, 10, "Operations")).toBe(false);
    expect(canCreateTask(webLead, { eventId: null, department: "Operations", assignee: "ops-mem" }, profiles).ok).toBe(true);
    expect(canCreateTask(webLead, { eventId: null, department: "Operations", assignee: "ops-lead" }, profiles).ok).toBe(true);
    // Still excludes non-target dept members & self when creator is not in the selected dept:
    expect(canCreateTask(webLead, { eventId: null, department: "Operations", assignee: "web-lead" }, profiles).ok).toBe(false);
    expect(canCreateTask(webLead, { eventId: null, department: null, assignee: "ops-mem" }, profiles).ok).toBe(false);
    expect(assignableProfilesFor(webLead, null, roster, "Web Development").map((p) => p.github_username).sort()).toEqual(["web-lead", "web-mem", "web-mem-2"]);
    expect(assignableProfilesFor(webLead, null, roster, "Operations").map((p) => p.github_username).sort()).toEqual(["ops-lead", "ops-mem"]);
  });

  it("members cannot claim a dept task awaiting triage (is_claimable = false); other dept leads and board cannot show interest or open for claims", () => {
    const triaged = task({ department: "Web Development", assignee: null, is_claimable: false, created_by: "ops-lead" });
    expect(canClaimTask(webMem, triaged)).toBe(false);
    expect(canShowInterest(webMem, triaged)).toBe(true);
    expect(canShowInterest(opsMem, triaged)).toBe(false);
    expect(canShowInterest(opsLead, triaged)).toBe(false);
    expect(canShowInterest(board, triaged)).toBe(false);
    expect(canOpenToClaim(opsLead, triaged)).toBe(false); // Ops lead cannot open Web Dev's pool!
    expect(canOpenToClaim(board, triaged)).toBe(false); // Board cannot bypass target Dept Lead triage!
    expect(canOpenToClaim(webLead, triaged)).toBe(true);

    const opened = { ...triaged, is_claimable: true };
    expect(canClaimTask(webMem, opened)).toBe(true);
    expect(canClaimTask(board, opened)).toBe(false);
    expect(canClaimTask(opsLead, opened)).toBe(false);
    expect(canShowInterest(webMem, opened)).toBe(false);
  });

  it("event coordinator narrows assignees when a dept is selected, excludes self when in another dept", () => {
    expect(canImportTasks(board)).toBe(true);
    expect(canImportTasks(webLead)).toBe(false);
    expect(canImportTasks(coordMem)).toBe(false);
    expect(canImportTasks(webMem)).toBe(false);
    expect(canCreateAnyTask(coordMem)).toBe(true);
    expect(canCreateAnyTask(webMem)).toBe(false);
    expect(canCreateTask(coordMem, { eventId: 10, department: "Operations", assignee: "ops-mem" }, profiles).ok).toBe(true);
    expect(canCreateTask(coordMem, { eventId: 99, department: "Operations", assignee: "ops-mem" }, profiles).ok).toBe(false);
    expect(canCreateTask(coordMem, { eventId: null, department: "Creative & Communications", assignee: "coord-mem" }, profiles).ok).toBe(false);
    expect(assignableProfilesFor(coordMem, 10, roster)).toHaveLength(roster.length);
    expect(assignableProfilesFor(coordMem, 10, roster, "Web Development").map((p) => p.github_username).sort()).toEqual([
      "web-lead",
      "web-mem",
      "web-mem-2",
    ]);
    expect(assignableProfilesFor(coordMem, 99, roster)).toEqual([]);
  });
});

describe("management, review, self-close lock, reopen & immutability", () => {
  it("dept lead manages tasks they created, unassigned own-dept tasks, or tasks assigned to own dept members (not self if created by another)", () => {
    const opsTask = task({ department: "Operations", assignee: "ops-mem", status: "in_review", is_claimable: false, created_by: "ops-lead" });
    const webCreatedOpsTask = task({ department: "Operations", assignee: "ops-mem", status: "in_review", is_claimable: false, created_by: "web-lead" });
    const webCreatedOpsTriage = task({ department: "Operations", assignee: null, suggested_assignee: "ops-mem", status: "open", is_claimable: false, created_by: "web-lead" });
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
    expect(canAssignOnTask(webLead, opsTask, "web-mem", profiles).ok).toBe(false); // opsTask was created by ops-lead
    // Cross-dept triage task created by web-lead: webLead CANNOT approve/direct-assign ops-mem; opsLead & board CAN!
    expect(canDirectAssignTask(webLead, webCreatedOpsTriage, profiles)).toBe(false);
    expect(canAssignOnTask(webLead, webCreatedOpsTriage, "ops-mem", profiles).ok).toBe(false);
    expect(canAssignOnTask(webLead, webCreatedOpsTask, "ops-lead", profiles, "Operations").ok).toBe(false);
    expect(canDirectAssignTask(opsLead, webCreatedOpsTriage, profiles)).toBe(true);
    expect(canAssignOnTask(opsLead, webCreatedOpsTriage, "ops-mem", profiles).ok).toBe(true);
    expect(canDirectAssignTask(board, webCreatedOpsTriage, profiles)).toBe(true);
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

  it("assignee submits for review & self-releases; buddy can only note; buddy interest available when no buddy is assigned", () => {
    const mine = task({ assignee: "web-mem", buddy: "ops-mem", status: "in_progress", is_claimable: false });
    expect(canSubmitForReview(webMem, mine)).toBe(true);
    expect(canReleaseTask(webMem, mine)).toBe(true);
    expect(canSubmitForReview(opsMem, mine)).toBe(false);
    expect(canReleaseTask(opsMem, mine)).toBe(false);
    expect(canAddTaskNote(opsMem, mine, profiles)).toBe(true);
    expect(allowedReviewDecisions(opsMem, mine, profiles)).toEqual([]);
    expect(canShowBuddyInterest(opsLead, mine)).toBe(false); // already has a buddy

    const noBuddy = task({ assignee: "web-mem", buddy: null, status: "in_progress", is_claimable: false });
    expect(canShowBuddyInterest(opsMem, noBuddy)).toBe(true);
    expect(canShowBuddyInterest(webMem, noBuddy)).toBe(false); // assignee cannot volunteer as own buddy
    expect(canShowBuddyInterest(opsMem, { ...noBuddy, status: "done" })).toBe(false);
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
    expect(findReopenConflictTask(cancelled, [cancelled])).toBeNull();
  });
});

describe("tabs, sorting & filters", () => {
  it("strips oversight/dept/event tabs appropriately and exposes merged mine + dept + events views", () => {
    expect(hasOversightTabs(webMem)).toBe(false);
    expect(canSeeTaskTab(webMem, "dept")).toBe(false);
    expect(canSeeTaskTab(webMem, "events")).toBe(false);
    expect(canSeeTaskTab(webLead, "dept")).toBe(true);
    expect(canSeeTaskTab(webLead, "all")).toBe(true);
    expect(canSeeTaskTab(coordMem, "events")).toBe(true);
    expect(canSeeTaskTab(coordMem, "all")).toBe(false); // coordinators get My events instead of duplicate All active
    expect(canSeeTaskTab(board, "dept")).toBe(false);

    expect(parseTaskFilters({ tab: "all" }, webMem).tab).toBe("mine");
    expect(parseTaskFilters({ tab: "review" }, webMem).tab).toBe("mine");
    expect(parseTaskFilters({ tab: "buddy" }, webMem).tab).toBe("mine");
    expect(parseTaskFilters({ tab: "events" }, coordMem).tab).toBe("events");
    expect(parseTaskFilters({ tab: "dept", dept: "Operations" }, webLead)).toMatchObject({ tab: "dept", depts: [] });
  });

  it("computes dashboard Task summary counts (active assigned + buddy, needs review, overdue)", () => {
    const overdueAssigned = task({ id: 1, assignee: "web-mem", status: "in_progress", due_date: "2026-12-20", department: "Web Development" });
    const buddyUpcoming = task({ id: 2, assignee: "ops-mem", buddy: "web-mem", status: "in_review", due_date: "2026-12-30", department: "Operations" });
    const doneOld = task({ id: 3, assignee: "web-mem", buddy: "web-mem", status: "done", due_date: "2026-12-01" });
    const webReview = task({ id: 4, assignee: "web-mem-2", status: "in_review", due_date: "2026-12-19", department: "Web Development" });
    const all = [overdueAssigned, buddyUpcoming, doneOld, webReview];

    // Regular member: counts assigned + buddy active, no needsReview card, own overdue:
    expect(dashboardTaskSummary(all, webMem, profiles, "2026-12-26")).toEqual({
      myActiveCount: 2,
      needsReviewCount: null,
      overdueCount: 1,
      overdueLabel: "Overdue",
      overdueHref: "/tasks?tab=mine&overdue=1",
    });

    // Dept Lead: sees Needs review + Dept overdue:
    expect(dashboardTaskSummary(all, webLead, profiles, "2026-12-26")).toEqual({
      myActiveCount: 0,
      needsReviewCount: 1,
      overdueCount: 2,
      overdueLabel: "Dept overdue",
      overdueHref: "/tasks?tab=dept&overdue=1",
    });

    expect(eventTasksHref(webLead, 10)).toBe("/tasks?tab=all&event=10");
    expect(eventTasksHref(coordMem, 10)).toBe("/tasks?tab=events&event=10");
    expect(eventTasksHref(webMem, 10)).toBe("/tasks?event=10");
  });

  it("merges My tasks + Buddy, isolates dept/coordinator active tasks, and supports multi-checkbox filtering", () => {
    const assignedToMe = task({ id: 1, department: "Web Development", assignee: "web-mem", status: "in_progress", is_claimable: false });
    const buddyForMe = task({ id: 2, department: "Operations", assignee: "ops-mem", buddy: "web-mem", status: "in_review", is_claimable: false, priority: "high" });
    const closedBuddy = task({ id: 3, department: "Operations", assignee: "ops-mem", buddy: "web-mem", status: "done", is_claimable: false });
    const webOpen = task({ id: 4, department: "Web Development", assignee: null, is_claimable: true, event_id: 10 });
    const crossDeptWebMem = task({ id: 5, department: "Operations", assignee: "web-mem", status: "in_progress", is_claimable: false, event_id: 10 });
    const all = [assignedToMe, buddyForMe, closedBuddy, webOpen, crossDeptWebMem];

    // Merged My tasks shows BOTH active assigned AND active buddy, excludes closed:
    expect(tasksForTab(all, webMem, parseTaskFilters({ tab: "mine" }, webMem), profiles).map((t) => t.id).sort()).toEqual([1, 2, 5]);
    // Dept Lead's My dept view shows active dept-tagged tasks AND tasks assigned to dept members (excludes done/cancelled):
    expect(tasksForTab(all, webLead, parseTaskFilters({ tab: "dept" }, webLead), profiles).map((t) => t.id).sort()).toEqual([1, 4, 5]);
    // Coordinator's My events view shows active tasks on event 10:
    expect(tasksForTab(all, coordMem, parseTaskFilters({ tab: "events" }, coordMem), profiles).map((t) => t.id).sort()).toEqual([4, 5]);

    // Multi-checkbox filters (arrays for dept, status, priority, person):
    const multi = parseTaskFilters(
      { tab: "mine", dept: ["Web Development", "Operations"], priority: ["normal", "high"], person: ["web-mem", "ops-mem"] },
      webMem,
    );
    expect(multi.depts).toEqual(["Web Development", "Operations"]);
    expect(countAdvancedTaskFilters(multi)).toBe(4);
    expect(tasksForTab(all, webMem, multi, profiles).map((t) => t.id).sort()).toEqual([1, 2, 5]);
  });

  it("groups events accurately into Open, Drafts, and Completed", () => {
    const evs: TaskEventSummary[] = [
      { id: 1, slug: "future", title: "Future Event", draft: false, date_mode: "exact", start_date: "2027-01-15" },
      { id: 2, slug: "ongoing", title: "Ongoing Event", draft: false, date_mode: "exact", start_date: "2026-12-20", end_date: "2026-12-30" },
      { id: 3, slug: "nodate", title: "TBA Event", draft: false, date_mode: "tba" },
      { id: 4, slug: "draft-ev", title: "Draft Event", draft: true, date_mode: "exact", start_date: "2025-01-01" },
      { id: 5, slug: "past", title: "Past Event", draft: false, date_mode: "exact", start_date: "2026-11-01", end_date: "2026-11-02" },
      { id: 6, slug: "override-past", title: "Closed Manually", draft: false, date_mode: "tba", status_override: "past" },
    ];
    expect(eventGroupFor(evs[0], "2026-12-26")).toBe("open");
    expect(eventGroupFor(evs[1], "2026-12-26")).toBe("open");
    expect(eventGroupFor(evs[2], "2026-12-26")).toBe("open");
    expect(eventGroupFor(evs[3], "2026-12-26")).toBe("drafts");
    expect(eventGroupFor(evs[4], "2026-12-26")).toBe("completed");
    expect(eventGroupFor(evs[5], "2026-12-26")).toBe("completed");
    const grouped = groupTaskEvents(evs, "2026-12-26");
    expect(grouped.open.map((e) => e.id)).toEqual([1, 2, 3]);
    expect(grouped.drafts.map((e) => e.id)).toEqual([4]);
    expect(grouped.completed.map((e) => e.id)).toEqual([5, 6]);
  });

  it("picks smart landing tab: Needs Review (if any) -> My Tasks (if non-review active) -> Open Pool", () => {
    const rev = task({ id: 1, status: "in_review", assignee: "web-mem", department: "Web Development" });
    const myProg = task({ id: 2, status: "in_progress", assignee: "web-lead", department: "Web Development", created_by: "web-lead" });
    const myRev = task({ id: 3, status: "in_review", assignee: "web-mem", department: "Web Development" });
    const myBuddyActive = task({ id: 5, status: "in_progress", assignee: "ops-mem", buddy: "web-mem", department: "Operations" });
    // Lead with reviewable task lands on review
    expect(defaultTaskTab([rev, myProg], webLead, profiles)).toBe("review");
    // Lead with in_progress task and no reviewable tasks lands on mine
    expect(defaultTaskTab([myProg], webLead, profiles)).toBe("mine");
    // Lead with nothing to review and nothing active lands on pool
    expect(defaultTaskTab([], webLead, profiles)).toBe("pool");
    // Member with in_review task only lands on pool; active buddy task lands on merged mine
    expect(defaultTaskTab([myRev], webMem, profiles)).toBe("pool");
    expect(defaultTaskTab([myBuddyActive], webMem, profiles)).toBe("mine");
    expect(defaultTaskTab([myRev, { ...myProg, id: 4, assignee: "web-mem" }], webMem, profiles)).toBe("mine");
    expect(EMPTY_TAB_COPY.review.title).toMatch(/review/i);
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

  it("derives unified task roles from CMS role and department cleanly", () => {
    expect(taskRoleFor("owner", "Board")).toBe("board");
    expect(taskRoleFor("owner", "Web Development")).toBe("lead");
    expect(taskRoleFor("owner", null)).toBe("member");
    expect(taskRoleFor("admin", "Board")).toBe("board");
    expect(taskRoleFor("admin", "Web Development")).toBe("lead");
    expect(taskRoleFor("admin", null)).toBe("member");
    expect(taskRoleFor("creator", "Web Development")).toBe("member");
    expect(taskRoleFor("member", "Operations")).toBe("member");
  });

  it("validates person name & department form cleanly", () => {
    const f = new FormData();
    f.set("github_username", "@web-lead");
    f.set("display_name", " ");
    f.set("department", "Web Development");
    expect(parsePersonProfileForm(f).ok).toBe(false);
    f.set("display_name", "Web Lead");
    expect(parsePersonProfileForm(f)).toEqual({
      ok: true,
      data: { github_username: "web-lead", display_name: "Web Lead", department: "Web Development" },
    });
  });
});
