# Fable CMS Task Manager — Canonical System Specification & Agent Guide

> **What this document is:** The single source of truth for the Fable CMS Task Manager implemented on branch `feat/task-manager` (migration `supabase/migrations/0023_tasks.sql`).
> **Intended audience:** Both human maintainers reviewing PRs and **AI coding/verification agents** onboarding onto this repository. It records the exact module map, role derivation formulas, database triggers/RPCs, authorization boundaries, and non-obvious React/SQL invariants so agents can locate logic cleanly without introducing regressions.
> **Related docs:** [ACCESS.md](ACCESS.md) (CMS auth levels outside Tasks), [SETUP.md](SETUP.md), [DEPLOY.md](DEPLOY.md).

---

## 0. Scope, Architectural Boundaries & Deferred Work

Agents MUST preserve these boundaries unless explicitly instructed otherwise:

1. **Isolated to `fable-cms`:** `fable-site` is completely untouched and MUST NOT be modified by Task Manager changes. Keep [src/lib/contract.ts](../src/lib/contract.ts), [src/lib/snapshot.ts](../src/lib/snapshot.ts), and public snapshot/release publishing decoupled from tasks.
2. **CMS Tiers vs. Task Roles:** Existing CMS tiers (`ROLES = ["member", "creator", "admin", "owner"]`) and SQL `role_rank()` govern site content, publishing, applications, registrations, and `/admins`. Task authority is **derived** from `(cms_role, club_department)` plus per-event `event_coordinators` — there is no separate stored `club_role` column and no `Club member` CMS tier.
3. **Rule of Dual Enforcement:** Every visibility check and state transition lives in **both** pure TypeScript ([src/lib/tasks.ts](../src/lib/tasks.ts)) for UI gating/validation **and** Postgres SQL (`SECURITY DEFINER` RPCs + RLS + `BEFORE`/`AFTER` triggers in [0023_tasks.sql](../supabase/migrations/0023_tasks.sql)) so bypassed UI controls cannot mutate invalid state. Keep both layers synchronized whenever changing a rule.
4. **Explicitly Deferred (NOT Implemented Here — Do Not Invent):**
   - Scoped CMS permissions & PII redaction/hiding for non-admin CMS roles on applications/registrations (planned as a separate future follow-up; admins currently export/scrub PII manually when sharing).
   - Per-member active task limits / workload caps (currently managed socially by department leads).
   - Multi-department task tagging (tasks currently belong to a single department or club-wide `null`).

---

## 1. File & Symbol Index

Use this index before grepping the repository.

| Layer | Repo Path | Key Exported Symbols / SQL Objects | Responsibility |
| :--- | :--- | :--- | :--- |
| **SQL Migration** | [supabase/migrations/0023_tasks.sql](../supabase/migrations/0023_tasks.sql)<br>[supabase/migrations/0024_task_import.sql](../supabase/migrations/0024_task_import.sql) | `task_profiles`, `event_coordinators`, `tasks`, `task_interests`, `task_updates`; helpers `task_role_for`, `my_task_role`, `my_task_department`, `is_event_coordinator`, `can_manage_task_row`, `has_reopen_permission`, `reopen_conflict_task_id`, `can_reopen_task_row`, `get_reopen_conflict_task_id`, `can_view_task_row`, `normalize_task_title`, `event_task_count`, `list_task_events`; RPCs `create_event_with_coordinators`, `set_event_coordinators`, `create_task`, `import_tasks_batch`, `update_task_details`, `assign_task_buddy`, `toggle_task_interest`, `toggle_buddy_interest`, `open_task_for_claiming`, `claim_task`, `release_task`, `submit_task_for_review`, `review_task`, `add_task_note`; triggers `t_task_profiles_stamp`, `t_admins_sync_task_profile`, `t_event_coordinators_max_2`, `t_tasks_guard`, `t_task_updates_guard`, `t_audit` | Authoritative schema, constraints, audit logging, RLS, row guards, reopen conflict locks, and transactional/batch RPCs |
| **Pure Domain Rules** | [src/lib/tasks.ts](../src/lib/tasks.ts)<br>[src/lib/task-import.ts](../src/lib/task-import.ts) | `DEPARTMENTS`, `CLUB_DIVISIONS`, `TASK_ROLES`, `taskRoleFor`, `actorDepartmentFor`, `TASK_STATUSES`, `TASK_PRIORITIES`, `TASK_UPDATE_KINDS`, `REVIEW_DECISIONS`, `TASK_TABS`, `canSeeTaskTab`, `hasOversightTabs`, `canViewTask`, `canCreateAnyTask`, `canImportTasks`, `canCreateTask`, `canSuggestCrossDept`, `canDirectAssignTask`, `canManageTask`, `canReopenTask`, `findReopenConflictTask`, `canAssignOnTask`, `canChangeBuddy`, `canShowBuddyInterest`, `canShowInterest`, `canOpenToClaim`, `canClaimTask`, `canSubmitForReview`, `canReleaseTask`, `allowedReviewDecisions`, `canAddTaskNote`, `assignableProfilesFor`, `eventGroupFor`, `groupTaskEvents`, `defaultTaskTab`, `parseTaskFilters`, `tasksForTab`, `dashboardTaskSummary`, `eventTasksHref`, `sortTasks`, `sortHistory`, `normalizeTaskTitle`, `parseTaskForm`, `parseSubmitReview`, `parseReasonNote`, `parseShortNote`, `parsePersonProfileForm`; `parseTaskJson`, import resolvers, `buildDraftRowsFromParsed`, `applyDraftRowPatch`, `validateImportRows`, `buildTaskImportLlmPrompt`, `skippedRowsToJson` | Pure rule functions, permission predicates (`canImportTasks` Board-only), event grouping, filter parsing, smart landing, Zod schemas, resilient JSON import parser, LLM-tolerant normalizers and duplicate validator |
| **Server Loaders & Parser** | [src/lib/tasks-db.ts](../src/lib/tasks-db.ts)<br>[src/lib/task-import-parse.ts](../src/lib/task-import-parse.ts) | `listTaskProfiles`, `listEventCoordinators`, `getTaskActor`, `listVisibleTasks`, `getVisibleTaskById`, `getReopenConflictInfo`, `listTaskInterests`, `listTaskUpdates`, `listTaskEvents`, `getEventTaskCount`, `parseTaskSpreadsheet` | Server-side Supabase queries (paginated `listVisibleTasks`) and server-only SheetJS CSV/XLSX parser |
| **CMS Roles & People Rules** | [src/lib/roles.ts](../src/lib/roles.ts)<br>[src/lib/admins.ts](../src/lib/admins.ts)<br>[src/lib/auth.ts](../src/lib/auth.ts) | `ROLES`, `MIN_ROLE`, `can`, `canSaveEvent`, `canDeleteEvent`, `NAV`; `rolesAddableBy`, `parseNewAdmin`, `canEditProfile`, `canRemove`, `canChangeRole`; `getAdmin`, `requireAdmin`, `requireCan`, `requireOwner` | CMS tier guards, navigation gating, `/admins` mutation rules, auth helpers |
| **People (`/admins`)** | [src/app/(admin)/admins/page.tsx](../src/app/%28admin%29/admins/page.tsx)<br>[actions.ts](../src/app/%28admin%29/admins/actions.ts)<br>[add-admin-form.tsx](../src/components/add-admin-form.tsx)<br>[people-list.tsx](../src/components/people-list.tsx) | `addAdminAction`, `savePeopleBatchAction`, `removeAdminAction` | Adding people with required name, batch-saving roles/divisions, syncing to `task_profiles` |
| **Events & Coordinators** | [src/app/(admin)/events/new/page.tsx](../src/app/%28admin%29/events/new/page.tsx)<br>[events/[id]/page.tsx](../src/app/%28admin%29/events/%5Bid%5D/page.tsx)<br>[content-actions.ts](../src/app/%28admin%29/content-actions.ts)<br>[event-form.tsx](../src/components/event-form.tsx)<br>[event-coordinators-field.tsx](../src/components/event-coordinators-field.tsx) | `saveEventAction`, `deleteEventAction` | Event CRUD, `create_event_with_coordinators` RPC, read-only vs editable coordinator UI, event task count link |
| **Tasks Workspace (`/tasks` & `/tasks/import`)** | [src/app/(admin)/tasks/page.tsx](../src/app/%28admin%29/tasks/page.tsx)<br>[tasks/actions.ts](../src/app/%28admin%29/tasks/actions.ts)<br>[tasks/import/page.tsx](../src/app/%28admin%29/tasks/import/page.tsx)<br>[tasks/import/actions.ts](../src/app/%28admin%29/tasks/import/actions.ts)<br>[tasks-workspace.tsx](../src/components/tasks-workspace.tsx)<br>[task-import-workspace.tsx](../src/components/task-import-workspace.tsx)<br>[tasks-filter-bar.tsx](../src/components/tasks-filter-bar.tsx)<br>[create-task-drawer.tsx](../src/components/create-task-drawer.tsx)<br>[task-pool-actions.tsx](../src/components/task-pool-actions.tsx) | `createTaskAction`, `claimTaskAction`, `toggleInterestAction`, `openToClaimAction`, `quickAssignAction`, `parseTaskJsonImportAction`, `commitTaskImportAction`, `TaskImportWorkspace`, `TasksFilterBar`, `MultiCheckDropdown` | Tabs, smart default landing, filters + Advanced Filters, drawer creation, triage & pool card actions, JSON mass import staging & summary |
| **Task Details (`/tasks/[id]`)** | [src/app/(admin)/tasks/[id]/page.tsx](../src/app/%28admin%29/tasks/%5Bid%5D/page.tsx)<br>[tasks/[id]/actions.ts](../src/app/%28admin%29/tasks/%5Bid%5D/actions.ts)<br>[task-detail-view.tsx](../src/components/task-detail-view.tsx) | `submitReviewAction`, `releaseTaskAction`, `reviewTaskAction`, `updateTaskDetailsAction`, `addTaskNoteAction`, `toggleBuddyInterestAction`, `assignBuddyAction`, `TaskDetailView`, `EditTaskSection` | Task inspection, review submission/approval/send-back, buddy assignment & interest, inline edits, notes, reopen |
| **Shared Select Controls** | [src/components/member-search-select.tsx](../src/components/member-search-select.tsx)<br>[src/components/event-search-select.tsx](../src/components/event-search-select.tsx)<br>[src/components/use-dropdown-keyboard.ts](../src/components/use-dropdown-keyboard.ts) | Keyboard & searchable select widgets | Arrow Down/Up + Enter navigation across coordinator, member/buddy, and grouped event selects |
| **Dashboard & Activity** | [src/app/(admin)/page.tsx](../src/app/%28admin%29/page.tsx)<br>[src/app/(admin)/activity/page.tsx](../src/app/%28admin%29/activity/page.tsx) | `dashboardTaskSummary`, `NOUN`, `lookups`, `nameOf` | Dashboard active/needs-review/overdue counts; Activity Log human-readable resolution of task/coordinator audit rows |
| **Local Dev & Tests** | [src/components/local-persona-bar.tsx](../src/components/local-persona-bar.tsx)<br>[src/app/(admin)/local-auth-actions.ts](../src/app/%28admin%29/local-auth-actions.ts)<br>[tests/tasks.test.ts](../tests/tasks.test.ts)<br>[tests/task-import.test.ts](../tests/task-import.test.ts)<br>[tests/admins.test.ts](../tests/admins.test.ts)<br>[tests/roles.test.ts](../tests/roles.test.ts)<br>[tests/live/tasks.live.test.ts](../tests/live/tasks.live.test.ts) | Local persona switcher & automated unit/live suites | Local-only persona switching against Docker Postgres; unit + live DB integration tests |

---

## 2. People, CMS Tiers, Club Divisions & Derived Task Roles

### 2.1 Club Departments & Divisions (`src/lib/tasks.ts`)
- **6 Operational Departments (`DEPARTMENTS`):**
  1. `Web Development`
  2. `Agentic AI`
  3. `Cloud DevOps & Security`
  4. `Operations`
  5. `Finance`
  6. `Creative & Communications`
- **`CLUB_DIVISIONS`:** The 6 departments above plus `Board`.
- Every CMS user has a synchronized row in `task_profiles` maintained automatically by triggers `t_admins_sync_task_profile` (`sync_admin_to_task_profile`) and `t_task_profiles_stamp` (`task_profiles_stamp`), holding their display name and division/department.

### 2.2 CMS Tiers vs. Derived Task Role (`taskRoleFor` / `task_role_for`)
Task roles (`TASK_ROLES`) are derived dynamically from CMS role + division — **not** stored as a separate role column:

| CMS Level (`ROLES`) | Division in `/admins` | Derived Task Role | CMS Authority Outside Tasks |
| :--- | :--- | :--- | :--- |
| `owner` or `admin` | `Board` | **`Board`** | `owner`: full CMS control (manage people up to `owner`, assign `Board`, roll back releases). `admin`: manage content, sign-ups, attendance/OD, coordinators, publish; add people up to `admin` and edit names/departments (cannot promote to `owner`, assign `Board`, change access levels reserved to `owner`, or remove people). |
| `owner` or `admin` | Any of the 6 `DEPARTMENTS` | **`Dept Lead`** (of that department) | **Precedence rule:** Having `owner` CMS access with an operational department (e.g., Web Dev owners managing the CMS) still resolves to **`Dept Lead`** of that department, **never** `Board`. Only explicit `Board` division grants `Board` task authority. `actorDepartmentFor` exposes their operational department. |
| `owner` or `admin` | Unassigned / none | No Board or Dept Lead division | Must still be explicitly assigned `Board` or a department to exercise Board/Lead task oversight. |
| `creator` | Any division (or none) | **`Member`** (of their department, if set) | Can create events (including initial non-self coordinators), edit draft events, and upload photos. Cannot publish or mark new events live, cannot edit live events, cannot modify coordinators on existing drafts. |
| `member` | Any division (or none) | **`Member`** (of their department, if set) | Read applications/registrations and participate in Tasks (plus Event Coordinator task powers if assigned to an event). |

- Note on `/admins` UI (`PeopleList`, `AddAdminForm`, `savePeopleBatchAction`):
  - Adding a new person requires a real display name up front.
  - Existing rows edit role and department/Board via a compact layout with one batch **Save** action at the bottom (`savePeopleBatchAction`), rather than per-row save buttons or inline name editing.
  - In the role reference table, the Owner card spans 2 columns so no orphan empty cell appears.

---

## 3. Events & Event Coordinators

- **Table & Trigger:** `event_coordinators` links `event_id` to `github_username`. `t_event_coordinators_max_2` (`guard_event_coordinators`) hard-enforces at most **2 coordinators per event** at the database level.
- **UI Placement (`EventForm`, `EventCoordinatorsField`):** Positioned after highlights and before pictures/loops; rendered via searchable `MemberSearchSelect` displaying real names with `@github_username` in muted secondary text.
- **Mutation & Self-Assignment Rules (`saveEventAction` / `create_event_with_coordinators`):**
  - **Creating a new event:** `owner`, `admin`, and `creator` may select 0–2 initial coordinators, created atomically with the event via `create_event_with_coordinators`. However, a non-admin/non-owner (`creator`) **cannot assign themselves** as coordinator — their own entry appears disabled/greyed out in the picker with explanatory text and is rejected server-side.
  - **Editing an existing draft or live event:** Only `owner` and `admin` may add or change coordinators; `creator` sees coordinators read-only on existing drafts.
  - **Publishing / draft visibility:** Draft events remain visible in the CMS Events list for creators and higher tiers; `creator` still cannot publish or mark events live.
- **Event Grouping (`eventGroupFor`, `groupTaskEvents`):** Used identically in `+ New task`, `/tasks/[id]` edit drawer, and the `/tasks` filter dropdown:
  1. **Open** (events currently ongoing, in the future, or without a date)
  2. **Drafts** (events still in draft — still selectable for creating tasks!)
  3. **Completed** (past events — still selectable for creating tasks!)

---

## 4. Creating Tasks, Assignee Filtering & Cross-Department Triage

### 4.1 Who Can Create Tasks (`canCreateTask`, `canCreateAnyTask`, `create_task`)
- **`Board`:** Can create tasks for any department or Club-wide (`department = null`), linked to any event or no event.
- **`Dept Lead`:** Can create tasks for their own department, any other department, or Club-wide, linked to any event or no event.
- **`Event Coordinator` (who is a regular `Member`):** Can create tasks **only** for an event they coordinate (`event_id` is required/locked to their coordinated event(s)); within that event, can target any department or Club-wide.
- **Non-coordinator `Member`:** Cannot create tasks (`+ New task` is hidden and RPC rejects).

### 4.2 Assignee & Buddy Dropdown Rules (`assignableProfilesFor`)
- **When a specific department is selected:** Assignee picker includes **only** members and leads belonging to that department — it excludes members of other departments, excludes `Board`, and excludes the creator if the creator does not belong to that department.
- **Task Buddy picker:** Unrestricted — may include anyone from any department, `Board`, or CMS level.

### 4.3 Club-Wide Open Pool vs. Cross-Department Triage (`canDirectAssignTask`, `canSuggestCrossDept`, `is_claimable`, `suggested_assignee`)
1. **Unassigned Club-wide (`department = null`, `assignee = null`):** Enters the open pool immediately claimable (`is_claimable = true`, **Claim task** visible to everyone).
2. **Same-department task created by that dept's `Lead`:** Lead may assign directly to a member of their dept (`assignee` set) or leave open/claimable (`is_claimable = true`).
3. **Cross-department task (created by `Board` or a Lead of a *different* department targeting department `D`):**
   - The creator **cannot** force direct assignment to a specific person in `D`. They may leave assignee empty OR select a **`suggested_assignee`** inside `D` (`canSuggestCrossDept`).
   - The task starts in **Awaiting Dept Triage** (`assignee = null`, `is_claimable = false`).
   - **Target dept members (`D`):** Do NOT see a `Claim task` button while in triage; instead they see **Show interest** (`toggle_task_interest` -> toggles `Interested ✓ (withdraw)`).
   - **Non-target leads & `Board`:** Cannot show assignee interest on another department's triage task and cannot open another department's triage task for claiming (`canShowInterest`, `canOpenToClaim`).
   - **Target dept Lead (`D`):** Sees the pending `suggested_assignee` (if provided) and the list of interested dept members (`task_interests` where `kind = 'assignee'`), and can:
     - Approve the suggested assignee or pick someone else (`quickAssignAction` / `update_task_details`), OR
     - Click **Open to claim** (`open_task_for_claiming`), flipping `is_claimable = true` so dept `D` members can claim first-come-first-serve (`claim_task`).

---

## 5. Task Visibility Matrix (`canViewTask` / `can_view_task_row`)

Visibility is enforced in SQL RLS (`can_view_task_row`) and mirrored in TS (`canViewTask`):

| Viewer Role | Unassigned Club-wide | Unassigned Dept (Triage or Open) | Assigned to Specific Person (Active / Review) | Buddy / Creator / Historical Assignee (`ever_assignees`) | Completed / Cancelled (`History`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`Board`** | Yes (all) | Yes (all) | Yes (all) | Yes (all) | Yes (entire club) |
| **`Dept Lead`** | Yes | Yes (all depts visible in pool/oversight) | Yes if own dept member, created by lead, assigned to lead, or lead is buddy/coordinator | Yes | Yes (entire club history is visible to Leads & Board) |
| **`Event Coordinator`** | Yes | Yes for coordinated event(s) | Yes for tasks linked to coordinated event(s) | Yes | Yes for coordinated event(s) |
| **`Member`** | Yes | Yes **only** for own department | **No** (hidden unless Member is assignee, buddy, creator, or Event Coordinator for that event) | Yes (sees tasks they are assigned to, buddied on, created, or in `ever_assignees`) | Yes **only** for tasks they created, completed, were assigned/unassigned from (`ever_assignees`), buddied on, or coordinated |

---

## 6. Lifecycle, Modifications, Review Loop & Immutability

### 6.1 Who Can Manage / Review / Close (`canManageTask` / `can_manage_task_row`)
A user can manage (close/approve, send back for changes, unassign, edit core task fields) a task **if and only if** at least one holds:
1. User is **`Board`**, OR
2. User is **`created_by`** of the task, OR
3. User is **`Event Coordinator`** on the task's linked `event_id`, OR
4. User is **`Dept Lead`** **AND** either `task.department` matches `my_task_department` OR the current `assignee`'s department matches `my_task_department`.

> **Critical rule:** A Dept Lead assigned a task created by someone else outside this rule does **not** self-close that task unless they qualify under one of the management clauses above; the creator (or Board / event coordinator / target dept lead) reviews and closes it. Assignees who are regular Members can **never** self-complete a task (`submit_task_for_review` only moves it to review).

### 6.2 State Transitions & RPCs

| Action | Allowed Actors | RPC / Action | Effect & Constraints |
| :--- | :--- | :--- | :--- |
| **Claim open task** | Eligible member/user when `is_claimable = true` & `assignee = null` (`canClaimTask`) | `claim_task` / `claimTaskAction` | First-come-first-serve assignment; appends to `ever_assignees`. |
| **Toggle assignee interest** | Target dept members when task is in triage (`canShowInterest`) | `toggle_task_interest` / `toggleInterestAction` | Inserts/deletes `(task_id, github_username, 'assignee')` in `task_interests`. |
| **Open to claim** | Target dept Lead / eligible manager (`canOpenToClaim`) | `open_task_for_claiming` / `openToClaimAction` | Sets `is_claimable = true` so dept members can claim. |
| **Assign / Quick-assign** | `canAssignOnTask` / `canManageTask` | `quickAssignAction` / `update_task_details` | Sets `assignee`, updates `ever_assignees`; `tasks_status_assignee_match` constraint guarantees status/assignee consistency. |
| **Release (unassign self)** | Current `assignee` (`canReleaseTask`) | `release_task` / `releaseTaskAction` | Returns task to unassigned pool/triage per pool state. |
| **Submit for review** | Current `assignee` (`canSubmitForReview`) | `submit_task_for_review` / `submitReviewAction` | Moves active task into review with short deliverable/comment (`parseSubmitReview`). |
| **Review (Send back / Complete / Cancel)** | `canManageTask` (`allowedReviewDecisions`) | `review_task` / `reviewTaskAction` | Can send back to open/in-progress multiple times with review note (`task_updates`), or close as `completed` / `cancelled`. |
| **Assign Buddy** | `canChangeBuddy`: managers, OR creator/self-assigned task (`NOT` allowed if someone else assigned the task to you) | `assign_task_buddy` / `assignBuddyAction` | Updates `buddy` **without** clearing or approving `suggested_assignee`. |
| **Toggle Buddy Interest** | Viewer when no buddy is currently set (`canShowBuddyInterest`) | `toggle_buddy_interest` / `toggleBuddyInterestAction` | Toggles `(task_id, github_username, 'buddy')` in `task_interests` inside `/tasks/[id]`. |
| **Add Short Note / Edit Metadata** | `canAddTaskNote` / `canManageTask` (while NOT completed/cancelled) | `add_task_note` / `update_task_details` | Event `event_id` can be attached/moved by Board/Leads (any event or null) or Member Coordinator (between events they coordinate). |
| **Reopen Completed/Cancelled** | `canReopenTask` / `can_reopen_task_row` | `review_task` / `reviewTaskAction` | Allowed **only** if: `completed_by = me` OR `created_by = me` OR `Board` OR (`Dept Lead` AND (`task.department = my_dept` OR `assignee.department = my_dept`)). |

### 6.3 History Immutability (`guard_tasks_mutation` & `guard_task_updates_insert`)
- Once a task is `completed` or `cancelled`, database triggers reject **all** field edits, buddy changes, and new `task_updates` notes — the **only** permitted mutation on a finished task is a valid **Reopen** by someone satisfying `can_reopen_task_row`.

---

## 7. UI Workspace (`/tasks`), Filters & Stage 5 CMS Integrations

### 7.1 Tabs & Smart Default Landing (`TASK_TABS`, `canSeeTaskTab`, `defaultTaskTab`)
- **My tasks:** Merged personal view containing tasks where you are `assignee` OR `buddy`.
- **My dept:** Visible to `Dept Lead` (`canSeeTaskTab`). Shows all non-completed, non-cancelled tasks related to their department. In this tab, the redundant **Department** filter dropdown is omitted and the **Person** filter dropdown lists only members/leads of that department.
- **Event tasks:** Visible to `Event Coordinator` users; scopes to tasks for event(s) they coordinate.
- **Needs review:** Oversight tab (`hasOversightTabs`) showing tasks awaiting review (`board`, `dept_lead`, `event_coordinator` as permitted).
- **Open pool:** Unassigned pool & awaiting-triage tasks (`triage` + `claimable`).
- **All active:** Club/oversight view of non-completed, non-cancelled tasks.
- **History:** Completed & cancelled tasks.
- **Smart landing (`defaultTaskTab` when `?tab=` is omitted):** Lands on **Needs review** if the user has tasks awaiting review -> else **My tasks** if user has active non-review work -> else **Open pool**. Empty tabs display playful encouraging empty states.
- **Card UX:** Entire task card row/box acts as the link target opening `/tasks/[id]`.

### 7.2 Filters & Keyboard Navigation (`TasksFilterBar`, `MultiCheckDropdown`, `useDropdownKeyboard`)
- **Default filter row:** Search input + multi-checkbox **Department** dropdown (hidden in `My dept`) + multi-checkbox **Event** dropdown (grouped into **Open**, **Drafts**, **Completed**).
- **Expandable Advanced filters:** Priority, Status, Person multi-checkbox dropdowns (`parseTaskFilters`) + Reset.
- **Keyboard navigation (`useDropdownKeyboard`):** Arrow Down / Arrow Up + Enter work across all searchable/multi-check dropdowns in tasks and event coordinators.

### 7.3 Related CMS Pages (Stage 5)
- **Dashboard ([src/app/(admin)/page.tsx](../src/app/%28admin%29/page.tsx)):** Renders `dashboardTaskSummary` metrics: **Active** (assignee + buddy), **Needs review**, and **Overdue** counts (with no redundant extra "Open tasks" link above the Tasks card).
- **Event Edit ([src/app/(admin)/events/[id]/page.tsx](../src/app/%28admin%29/events/%5Bid%5D/page.tsx)):** Shows linked task count (`getEventTaskCount` -> `event_task_count`) and links via `eventTasksHref` (`/tasks?event=<id>`).
- **Activity Log ([src/app/(admin)/activity/page.tsx](../src/app/%28admin%29/activity/page.tsx)):** `t_audit` (`audit_row_change`) logs all 5 task tables; `NOUN`, `lookups`, and `nameOf` resolve IDs/usernames to task titles, event names, and member display names.

---

## 8. Non-Obvious Engineering Invariants & Gotchas (Read Before Editing!)

Every item below corresponds to a real subtle bug already diagnosed and fixed on `feat/task-manager`:

1. **React 19 `<form action>` Auto-Reset Bug (`CreateTaskDrawer`, `EditTaskSection`):**
   - Native React `<form action={serverAction}>` calls `form.reset()` on **both** success and server-side validation error, silently snapping controlled `<select name="department">` / assignee state back to defaults while the user fixes an error.
   - **Invariant:** Forms backed by `useActionState` that hold controlled state (`CreateTaskDrawer`, `EditTaskSection`) MUST submit via `onSubmit` calling `e.preventDefault(); startTransition(() => action(new FormData(e.currentTarget)))` rather than `<form action={...}>`, and only reset inputs explicitly when the action succeeds.
2. **PL/pgSQL Three-Valued `NULL` Trap (`COALESCE(..., false)`):**
   - In Postgres, `IF NOT some_boolean_fn(...)` evaluates to `NULL` (and does **not** raise!) if `some_boolean_fn` returns `NULL` instead of `FALSE` (for instance on empty subqueries or nullable comparisons).
   - **Invariant:** Every SQL security predicate (`can_manage_task_row`, `can_reopen_task_row`, `can_view_task_row`, `is_event_coordinator`) MUST wrap return expressions in `COALESCE(..., false)` and avoid bare unguarded `NOT (...)` on nullable values.
3. **Preserving `suggested_assignee` During Buddy Assignment (`assign_task_buddy` vs `update_task_details`):**
   - Updating `buddy` on an open triage task MUST use the dedicated `assign_task_buddy` RPC (not `update_task_details`), so an unapproved `suggested_assignee` stays intact for dept lead triage.
   - In `EditTaskSection`, the assignee select initializes blank (`""`) when Target Lead / Board / Coordinator opens edit on a triage task with `suggested_assignee` so unrelated edits (title/priority/due date) do not accidentally approve the suggestion.
4. **Multi-Event Coordinator `event_id` Edits:**
   - `update_task_details` lets `Board` and `Dept Leads` move `event_id` across any event or `null`, whereas a `Member` Event Coordinator may only attach/move `event_id` between events they actually coordinate.
5. **Stretched-Link Task Cards (`after:inset-0`):**
   - Clicking anywhere on a task card opens `/tasks/[id]` via a stretched link (`after:inset-0`). Interactive card controls (`Claim`, `Show interest`, `Open to claim`, `Assign` dropdown) MUST live inside `relative z-10`, and parent `<li>` items carry `focus-within:z-20` so expanded dropdown menus are never clipped beneath sibling cards.
6. **`useDropdownKeyboard` Empty-List Enter Guard:**
   - `Enter` selects the highlighted option only when filtered options exist (`count === 0` is guarded), preventing invalid selection or unintended form behavior on zero-match queries.
7. **PostgREST Schema Cache Reload on Migration Deploy:**
   - `supabase/migrations/0023_tasks.sql` and `supabase/migrations/0024_task_import.sql` end with `NOTIFY pgrst, 'reload schema';`. When deploying migrations to production Supabase, run migrations **before** deploying/restarting the Next.js app so PostgREST immediately recognizes new tables and RPC signatures.
8. **SheetJS Server-Only Boundary (`task-import-parse.ts` vs `task-import.ts`):**
   - `xlsx` (~1 MB) MUST only be imported by server-side `src/lib/task-import-parse.ts` (never in `"use client"` components or `src/lib/task-import.ts`). CSV uploads decode UTF-8/UTF-16 BOMs and strip markdown fences *before* `XLSX.read(..., { type: "string", raw: true })`, and `.xlsx` date cells use `XLSX.SSF.parse_date_code` directly to avoid `Asia/Kolkata` timezone shifts and US `MM/DD/YY` flips.
9. **Cancelled Task Reopen Conflict Lock (`reopen_conflict_task_id` / `tasks_dedupe_lock`):**
   - `cancelled` tasks do not block mass-importing a fresh replacement task, but once a matching non-`cancelled` task exists on `(event_id, normalize_task_title(title), due_date, department)` (with unassigned or overlapping assignee/`ever_assignees`), the `cancelled` task becomes non-reopenable in both SQL (`has_reopen_permission` + `reopen_conflict_task_id` checked under `tasks_dedupe_lock`) and `/tasks/[id]`.

---

## 9. Local Environment, Commands & Test Verification

- **Database & Migration Tooling:**
  - Local Postgres + PostgREST harness: [scripts/local-pg.mjs](../scripts/local-pg.mjs), [scripts/local-supabase-proxy.mjs](../scripts/local-supabase-proxy.mjs), [scripts/dev-local.mjs](../scripts/dev-local.mjs), [scripts/with-env.mjs](../scripts/with-env.mjs)
  - DB / backup helpers: [scripts/db.mjs](../scripts/db.mjs), [scripts/backup.mjs](../scripts/backup.mjs)
  - Local ports when running the Docker test harness: Postgres `127.0.0.1:5439/fable_local`, PostgREST `127.0.0.1:54392`, proxy `127.0.0.1:54391`, Next.js local dev `http://localhost:3006` (with [local-persona-bar.tsx](../src/components/local-persona-bar.tsx) / [local-auth-actions.ts](../src/app/%28admin%29/local-auth-actions.ts)).
- **Automated Test Suites (`fable-cms`):**
  - Pure unit tests:
    - [tests/tasks.test.ts](../tests/tasks.test.ts) (25 tests — role derivation, visibility, triage, review loops, filtering, event grouping, smart landing, dashboard summary)
    - [tests/admins.test.ts](../tests/admins.test.ts) (12 tests — `/admins` validation, addable roles, Board/dept permissions)
    - [tests/roles.test.ts](../tests/roles.test.ts) (18 tests — CMS tier permissions & non-Tasks isolation)
  - Live Postgres + RLS + RPC integration suite:
    - [tests/live/tasks.live.test.ts](../tests/live/tasks.live.test.ts) (6 tests invoked via [scripts/run-live-tests.mjs](../scripts/run-live-tests.mjs) against the local Docker DB — exercises actual RLS policies, triggers, coordinator caps, triage/claim/release/review/immutability/reopen, never touching remote cloud Supabase).
