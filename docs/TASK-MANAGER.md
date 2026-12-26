# Fable CMS Task Manager — Complete System Reference

> Last updated: 2026-12-26 (`feat/task-manager`, migration `0023_tasks.sql`). For CMS levels outside Tasks, see [ACCESS.md](ACCESS.md).

---

## 1. What the System Does

The Task Manager adds club-wide operational tracking inside `fable-cms` so jobs are never dropped because team members assumed someone else was handling them:

- **Single accountability:** Every active job has at most **one assignee** (`assignee`), rather than shared group ownership.
- **Optional Task Buddy:** Any task can have a **Task Buddy** (`buddy`) from any department, Board, or CMS role who follows up on progress and posts follow-up notes.
- **Department triage vs open pool:** Club-wide tasks (`department = null`, `assignee = null`) are immediately claimable first-come, first-serve. Department-tagged tasks created by Board, Event Coordinators, or another department's Lead start in **department triage** (`Awaiting Dept Triage`) so that department's members can signal **"Show interest"** until their Department Lead picks someone or opens it to claim.
- **Cross-department suggestion (no forced assignment):** If one Department Lead creates a task for another department (e.g. Ops Lead → Finance), they can pick someone in Finance as a **suggested assignee** (`suggested_assignee`). The task remains in Finance triage until Finance's Lead approves that suggestion, picks someone else, or opens it for claiming.
- **Event Coordinators:** Up to **2 Event Coordinators** per event can plan and manage tasks across *all* departments for their event, even if they are regular `Member` or `Creator` users in the CMS.
- **GitHub PR-style review loop:** Assignees claim or receive tasks → submit deliverables with a summary & optional link (`in_review`) → reviewers can request changes (`in_review` → `in_progress` as many times as needed), un-assign back to `open`, cancel, or approve & close (`done`).
- **Permanent audit & history:** Completed (`done`) tasks are **permanently immutable** across UI, RPCs, triggers, and update logs. Cancelled tasks stay in History unless explicitly reopened. Every row change is logged to `audit_log` and visible on `/activity`.
- **Short tracker, not a chat app:** Designed for concise progress notes, follow-ups, deliverables, and status updates (`task_updates`), while detailed conversations continue on regular channels.
- **Hard separation from the public website:** `fable-site` is untouched. Task Manager data (`task_profiles`, `event_coordinators`, `tasks`, `task_interests`, `task_updates`) never enters `contract.ts`, `snapshot.ts`, or published releases.

---

## 2. People, CMS Roles, Departments & Derived Task Roles

Management of names, departments, and CMS roles lives in one unified screen: **People** (`/admins`). There is no separate `task_role` column or `/tasks/team` route.

### 2.1 Divisions & Departments (`task_profiles`)

Each CMS user in `admins` has a synced row in `public.task_profiles` holding:
- `display_name` (actual human name shown across UI selectors alongside `@username`)
- `cms_role` (automatically synced from `admins.role` via trigger)
- `department` (`null` or one of **Board** + the **6 club departments**):
  1. `Board` (only allowed for CMS `admin` or `owner`)
  2. `Web Development`
  3. `Agentic AI`
  4. `Cloud DevOps & Security`
  5. `Operations`
  6. `Finance`
  7. `Creative & Communications`

### 2.2 How Task Roles Are Derived (`task_role_for(cms_role, department)`)

Inside Tasks, permissions come from combining CMS role and department (`src/lib/tasks.ts` + SQL `my_task_role()`):

| CMS Role (`admins.role`) | Department (`task_profiles.department`) | Derived Task Role | Meaning in Tasks |
|---|---|---|---|
| `owner` or `admin` | **`Board`** | **`board`** | Club-wide oversight and management across all departments. |
| `owner` or `admin` | Any of the **6 departments** | **`lead`** | Department Lead of that specific department (**Note:** an `owner` in a department acts as that dept's `lead`, *not* `board`). |
| `owner` or `admin` | *Unassigned (`null`)* | **`member`** | Regular member tier in Tasks until given a department or `Board`. |
| `creator` or `member` | Any department or `null` | **`member`** | Regular member of their assigned department (unless appointed Coordinator on specific event(s)). |

### 2.3 Who Can Manage People (`/admins`)

| Action on `/admins` | `Member` / `Creator` | `Admin` | `Owner` |
|---|---|---|---|
| Open `/admins` | No | Yes (read + edit allowed fields) | Yes (full control) |
| Add new user (`username`, `name`, `role`, `department`) | No | Up to **`admin`** & any of the 6 departments (cannot add `owner` or `Board`) | Any level (`member`–`owner`) & `Board` / any department |
| Batch edit existing **Department** | No | Non-`owner`, non-`Board` rows only (cannot set `Board`) | All rows except lowering `Board` below `admin`/`owner` (cleared automatically) |
| Batch edit **CMS Access Role** | No | No | Yes (cannot change own level; last owner protected by trigger & app) |
| Remove a user | No | No | Yes (cannot remove self or last owner; removed assignees remain readable as `@username` in task history) |

*Adding a person requires their actual `display_name` (2–80 chars); saving role/department changes uses the single **Save changes** button at the bottom of the People list (`savePeopleBatchAction`).*

---

## 3. Events & Event Coordinators

### 3.1 Who Can Create & Edit Events

| Action | `Member` | `Creator` | `Admin` | `Owner` |
|---|---|---|---|---|
| Create new **draft** event (`/events/new`) | No | Yes | Yes | Yes |
| Edit existing **draft** event (`/events/[id]`) | No | Yes | Yes | Yes |
| Create or edit **live** (`draft = false`) event, or publish/un-draft | No | No | Yes | Yes |
| Publish release to public site (`/`) | No | No | Yes | Yes |
| Delete event | No | Drafts only (if no registrations, attendance, or tasks) | Any event (if no registrations, attendance, or tasks) | Any event (if no registrations, attendance, or tasks) |

> Events that already have tasks (`event_task_count > 0`) cannot be deleted (`events.id` FK `on delete restrict`, plus UI delete guard). Hide the event instead so task history is preserved.

### 3.2 Who Can Be & Assign Event Coordinators (`event_coordinators`)

- **Eligible coordinators:** Anyone listed in `task_profiles` (any CMS role and any department), up to **2 coordinators per event** (enforced by advisory lock + trigger `guard_event_coordinators`).
- **Who can set or change Event Coordinators:**
  - **On new event creation (`/events/new`, `create_event_with_coordinators` RPC):**
    - `Creator`: May assign **0–2 teammates** as initial coordinators on creation, **but cannot add themselves** (their own entry appears greyed out and unclickable with *"You cannot put yourself"*, enforced identically in UI, `saveEventAction`, RPC, and table trigger).
    - `Admin` & `Owner`: May assign 0–2 coordinators including themselves.
  - **On existing events (`/events/[id]`):**
    - `Creator`: **Read-only** (cannot add or remove coordinators on existing drafts or live events; blocked in UI, server action, and `event_coordinators` RLS).
    - `Admin` & `Owner`: Can add or remove coordinators on any existing event (field sits after **Highlights** and before **Pictures and loop**, saved with the main **Save** button).

### 3.3 What Event Coordinators Can Do

Being an Event Coordinator grants **full task authority scoped strictly to their coordinated event(s)** (independent of their CMS role or department):
- Create tasks for that event (dropdown locks to their coordinated event(s) unless they are also `Board` or `Dept Lead`).
- Directly assign tasks **across all departments** for that event (and approve cross-department suggestions).
- Open department triage tasks for claiming on that event.
- Edit, review, request changes, un-assign, cancel, reopen (when cancelled), or change Task Buddy on **any** task belonging to their event — **including closing tasks assigned to themselves** (the Dept Lead self-close lock does not restrict an Event Coordinator on their own event).
- View a dedicated **`My events`** tab and **`Needs review`** tab on `/tasks`.
- Has **zero elevated permissions outside `/tasks`** and **zero coordinator permissions on tasks outside their coordinated event(s)**.

---

## 4. Creating Tasks & Department Triage (`+ New task`)

### 4.1 Who Can Create Tasks (`canCreateAnyTask` & `create_task`)

- **Allowed:** `Board`, `Dept Leads`, and anyone coordinating ≥ 1 event (`isCoordinatorFor`).
- **Blocked:** Regular non-coordinator `Member` and `Creator` accounts (`+ New task` drawer is hidden, and `create_task` RPC rejects).

### 4.2 Dropdown Behavior While Creating a Task

- **Event (`EventSearchSelect`):** Searchable popover grouped in order by:
  1. **General / Club-wide (no event)** (available to `Board` and `Dept Leads`; hidden for coordinator-only users).
  2. **Open** — non-draft events whose date is upcoming, currently ongoing, or undecided/TBA (`!draft` and `deriveStatus !== "past"`).
  3. **Drafts** — unpublished draft events (`draft = true`).
  4. **Completed** — non-draft events that are in the past (`deriveStatus === "past"`, including manual `status_override = "past"`).
  - *Draft and Completed events remain selectable* so pre-planning drafts or post-event wrap-up tasks can still be filed.
- **Department:** `Club-wide (any department)` or one of the 6 departments.
- **Assign to / Suggest assignee (`MemberSearchSelect`):**
  - When a **specific department `D`** is chosen: filtered strictly to members and leads of department `D` (excludes `Board`, other departments, and the creator if not in `D`). Switching departments clears an out-of-dept selection.
  - When **`Club-wide`** is chosen: `Board` / `Coordinator` see everyone; `Dept Leads` see only themselves and their own department.
- **Task Buddy:** Always optional and **unrestricted** — can be any CMS member from any department, Board, or role.

### 4.3 What Happens on Create (Direct Assignment vs Claimable vs Triage vs Suggestion)

| Creator | Chosen Department | Chosen Assignee / Pick | Starting State (`status` / `assignee` / `is_claimable` / `suggested_assignee`) |
|---|---|---|---|
| Anyone allowed | `Club-wide` (`null`) | **Picked someone** *(Board/Coord: anyone; Lead: self or own dept)* | `in_progress`, `assignee = picked`, `is_claimable = false` |
| Anyone allowed | `Club-wide` (`null`) | **Unassigned** | `open`, `assignee = null`, **`is_claimable = true`** (first-come, first-serve claimable by anyone in club) |
| **Target Dept Lead** (`actor.dept === D`), **Board**, or **Event Coordinator** | Dept `D` | **Picked someone in `D`** | `in_progress`, `assignee = picked`, `is_claimable = false` (directly assigned) |
| **Target Dept Lead** (`actor.dept === D`) | Dept `D` | **Unassigned** | `open`, `assignee = null`, `is_claimable = true` by default (can untick *"Open for immediate claiming"* to start in `D` Triage) |
| **Board** or **Event Coordinator** | Dept `D` | **Unassigned** | `open`, `assignee = null`, **`is_claimable = false`** (`Awaiting Dept Triage` in `D`) |
| **Different Dept Lead** (`actor.dept !== D`, e.g. Ops Lead → Finance) | Dept `D` | **Unassigned** | `open`, `assignee = null`, `is_claimable = false` (`Awaiting Dept Triage` in `D`) |
| **Different Dept Lead** (`actor.dept !== D`, e.g. Ops Lead → Finance) | Dept `D` | **Suggested someone in `D`** | `open`, `assignee = null`, **`is_claimable = false`**, **`suggested_assignee = picked`** (`Awaiting Dept Triage`; logs initial suggestion note) |

---

## 5. Task Visibility — Who Can See Which Tasks

Enforced on the database (`tasks_read` RLS policy and `can_view_task_row`) and mirrored in `src/lib/tasks.ts`:

| Task State & Scope | Regular Member (`dept = X`) | Regular Member (`dept = Y`) | Buddy (`buddy = me`) | Event Coordinator *(only if `event_id` is theirs)* | Any Dept Lead (`lead`) | `Board` |
|---|---|---|---|---|---|---|
| Active, Unassigned, **Club-wide** | Visible | Visible | Visible | Visible | Visible | Visible |
| Active, Unassigned, **Dept `X`** | Visible | **Hidden** | Visible | Visible (if event match) | Visible | Visible |
| Active, **Assigned** (`in_progress` / `in_review`, Dept `X`) | **Hidden** *(unless Assignee or Buddy)* | **Hidden** *(unless Buddy)* | Visible | Visible (if event match) | Visible | Visible |
| History (`done` / `cancelled`) | Visible **only if** Assignee, in `ever_assignees` *(formerly assigned)*, or Buddy | Visible **only if** Assignee, in `ever_assignees`, or Buddy | Visible | Visible (if event match) | Visible | Visible |

- **Interests (`task_interests_read` RLS):** Regular members can only read their own interest rows. `Board`, all `Dept Leads`, and the task's `Event Coordinator` can see all interested people (`assignee` and `buddy` volunteers).
- **Non-CMS strangers (`role_rank = 0` or `anon`):** Zero access to any table or RPC.

---

## 6. Actions, Modifications, Review Lifecycle & Immutability

### 6.1 Action & Modification Permissions Summary

| Action | Allowed Actors | Explicit Blocks / Guards |
|---|---|---|
| **Show interest (assignment)** (`toggle_task_interest`) | **Only** regular `Member`s belonging to `task.department` on an `open`, unassigned, non-claimable (`is_claimable = false`) dept task. | Blocked for `Board`, all `Dept Leads`, wrong-dept Members, Coordinators (unless regular Member in that dept), or already-claimable tasks. |
| **Open to claim** (`open_task_for_claiming`) | **Only** target **`Dept Lead`** (`actor.dept === task.department`) or **`Event Coordinator`** for that event. | Blocked for `Board`, Leads of other departments, and regular Members. Automatically clears `suggested_assignee`. |
| **Approve suggested assignee** / **Direct assign** | **`Board`**, **`Event Coordinator`** (for that event), or target **`Dept Lead`** (plus own-dept assignment on `Club-wide` tasks for Leads). | Blocked for cross-dept creator Lead (e.g. Ops Lead cannot approve or assign inside Finance; `canDirectAssignTask = false`). |
| **Claim task** (`claim_task`) | Anyone if `Club-wide`; members of `task.department` or `Event Coordinator` if dept-tagged. Requires `status = 'open'`, `assignee = null`, `is_claimable = true`. | Blocked if `is_claimable = false` (`Awaiting Dept Triage`). Atomic DB `UPDATE ... WHERE` prevents concurrent double-claims. Clears `suggested_assignee`. |
| **Show interest to be buddy** (`toggle_buddy_interest`) | Any user who can **view** the active task, when `task.buddy === null` and `task.assignee !== me`. | Blocked if hidden via RLS (`can_view_task_row`), task already has a buddy, user is the current assignee, or task is `done`/`cancelled`. |
| **Assign / Change Buddy** (`assign_task_buddy` / `update_task_details` via `assignBuddyAction`) | Must pass `canManageTask` **and** `canChangeBuddy` (not assigned to self by someone else, unless Event Coordinator). Assigning a buddy preserves any pending `suggested_assignee` and clears `'buddy'` interest votes. | Anyone assigned a task by someone else **cannot choose or change their own buddy** (Dept Lead included, unless they are the creator or Coordinator on that task's event). |
| **Release task back to open** (`release_task`) | Current **`assignee`** while `status = 'in_progress'` (requires reason 3–500 chars). | Club-wide resets to `open` (`is_claimable = true`); **department-tagged tasks reset back to triage (`is_claimable = false`)**. |
| **Submit for review** (`submit_task_for_review`) | Current **`assignee`** while `status = 'in_progress'` (summary 3–1000 chars + optional `https://` or `http://` link). | Cannot submit someone else's task; members cannot self-close directly. |
| **Edit task metadata** (`update_task_details`) | `canManageTask` (`Board`, `Event Coordinator` for event, `task.created_by`, or `Lead` owning dept of task/assignee). | Cross-dept Lead cannot directly force-assign or swap assignee in another dept (updates `suggested_assignee` only if open). Blocked once `done` or `cancelled`. |
| **Post short note / follow-up** (`add_task_note`) | Active task's **`assignee`**, **`buddy`** (auto-tagged `Follow-up`), or anyone passing `canManageTask` (1–500 chars + optional URL). | Non-buddy, non-assignee reviewers without `canManageTask` cannot post; permanently blocked once `done` or `cancelled`. |
| **Review: Request changes** (`review_task`) | Anyone passing `canManageTask` while `status = 'in_review'` (requires note 3–500 chars). | Moves `in_review` → `in_progress` (cycle can repeat as many times as needed). |
| **Review: Un-assign** (`review_task`) | Anyone passing `canManageTask` while `in_progress` or `in_review`. | Clears assignee & review info; `Club-wide` returns claimable, **dept task returns to triage (`is_claimable = false`)**. |
| **Review: Approve & close** (`review_task`) | `Board`, `Event Coordinator` (on event), `task.created_by`, or `Lead` of task/assignee's dept — **EXCEPT Dept Lead self-close lock**. | **Dept Lead self-close lock:** A Dept Lead **cannot** approve/close/manage a task assigned to *themselves* if someone else created it (`created_by !== me` & `!isCoordinatorFor`) — creator or Board closes it. Marks `done`, stamps `completed_by` & `completed_at`. |
| **Cancel task** (`review_task`) | Anyone passing `canManageTask` while task is active (`open`, `in_progress`, `in_review`). | Moves to `cancelled`, sets `is_claimable = false`, `completed_by`, `completed_at`. |
| **Reopen cancelled task** (`review_task`) | Only on `cancelled` tasks: `Board`, `Event Coordinator`, `created_by`, `completed_by`, or `Lead` matching `task.department` or `assignee`'s dept (`canReopenTask`). | Returns `cancelled` → `open` with `assignee = null`, clears completion/review fields, sets `is_claimable = (department is null)` (so dept tasks re-enter triage). |

### 6.2 Permanent `done` Immutability

Once a task reaches **`done`**:
- Both DB triggers (`guard_tasks_mutation` and `guard_task_updates_insert`) and every RPC refuse all `UPDATE`, `DELETE`, reopen transitions, metadata edits, and new `task_updates` notes.
- `done` tasks can only ever be viewed in **History** (subject to visibility rules).

### 6.3 Task Lifecycle Diagram

```
                 +-----------------------------------------------+
                 v   (release / unassign / reopen)              |
[Created] ---> [open] -----(Open to claim / Club-wide)----> [open (claimable)]
  |              |  ^                                            |
  | (Direct      |  | (Awaiting Dept Triage:                     | (Claim)
  |  assign)     |  |  Show interest / Suggested assignee)       |
  |              |  |                                            v
  +--------------+--+---(Approve suggested / Assign)------> [in_progress]
                                                             |        ^
                                           (Submit review)   |        | (Request changes:
                                                             v        |  repeatable loop)
                                                         [in_review] -+
                                                             |
                              (Approve & close)              v
            (Active -> Cancel) -----> [cancelled]          [done] (PERMANENTLY IMMUTABLE)
                                          |
                              (Reopen) ---+--> back to [open]
```

---

## 7. Tabs, Smart Landing, Sorting & Filtering (`/tasks`)

### 7.1 Workspace Views (Underline Tabs)

Tabs are divided into three clean visual groups: **Inbox** (`Needs review`, `My tasks`, `Open pool`), **Scope** (`My dept`, `My events`, `All active`), and **Archive** (`History`):

| Tab (`?tab=`) | Who Sees It | Which Tasks Appear | Notes |
|---|---|---|---|
| **Needs review** (`review`) | `Board`, `Dept Leads`, `Event Coordinators` | `status = 'in_review'` where `canManageTask` is true for you. | Shows urgent clay-colored badge when `> 0`. |
| **My tasks** (`mine`) | Everyone | Active tasks where `assignee === me` **OR** `buddy === me`. | Merged view; buddy tasks display a `Buddy` tag alongside status pills. |
| **Open pool** (`pool`) | Everyone | Active `open` unassigned tasks (`claimable`, `Show interest` triage tasks in your dept, or unassigned tasks you manage/created). | Houses inline Claim, Show Interest, Approve Suggested, Open to Claim, and Assign… controls. |
| **My dept** (`dept`) | `Dept Leads` *(CMS `admin`/`owner` + club department)* | All active (`open`, `in_progress`, `in_review`) tasks tagged to your department **or** assigned to a member of your department. | Hides `Department` filter (redundant) and restricts `Person` filter to your dept's members & leads. |
| **My events** (`events`) | Users coordinating ≥ 1 event (`coordinatedEventIds > 0`) | All active tasks linked to event(s) you coordinate. | Gives coordinators a dedicated operational board without adding a redundant `All active` tab for non-Lead members. |
| **All active** (`all`) | `Board` & `Dept Leads` | All active tasks across the entire club. | Club-wide active oversight; excluded for non-Lead/non-Board coordinators to reduce clutter. |
| **History** (`history`) | Everyone | `done` & `cancelled` tasks visible to you. | Sorted newest `completed_at` / `updated_at` first. |

- **Smart landing tab (`defaultTaskTab`):** Opening `/tasks` with no `?tab=` parameter automatically lands on:
  1. **`Needs review`** (if you have any `in_review` task you can review/manage), else
  2. **`My tasks`** (if you have any active task in a non-review state where you are assignee or buddy), else
  3. **`Open pool`**.
- **Empty states:** Each tab displays friendly tailored copy when empty without active filters (`"Woohoo, no tasks waiting to be reviewed!"`, etc.).
- **Default sorting (`sortTasks`):** Overdue active tasks first (`due_date < today IST`) → earliest `due_date` (undated last) → highest priority (`Urgent > High > Normal > Low`) → newest task ID.

### 7.2 Clickable Task Cards

- Clicking **anywhere inside a task card box** navigates cleanly to `/tasks/[id]` via a stretched overlay link (`after:inset-0`), while nested interactive elements (`Claim task`, `Show interest`, `Open to claim`, `Approve`, `Assign…` picker, `Deliverable link ↗`) sit on a higher layer (`z-10`) so buttons, links, and dropdown popovers stay interactive without triggering navigation.

### 7.3 Search, Multi-Checkbox Filters & Keyboard Dropdowns

- **Default filter strip:**
  - **Search** (`q`): matches title, description, department, creator, assignee/buddy usernames, and display names.
  - **Department** (`dept`): multi-select checkboxes (`Club-wide` + 6 departments); hidden on `My dept`.
  - **Event** (`event`): searchable multi-select checkboxes (`General (no event)` + **Open**, **Drafts**, **Completed** groups).
  - **Advanced filters** toggle *(auto-opens when any advanced filter is active, otherwise keeps selected state preserved via hidden inputs)*:
    - **Priority** (`priority`): multi-select checkboxes (`Low`, `Normal`, `High`, `Urgent`).
    - **Status** (`status`): multi-select checkboxes (`Open`, `In progress`, `In review`, `Done`, `Cancelled`).
    - **Person** (`person`): searchable multi-select checkboxes matching assignee, buddy, or (in `History`) `ever_assignees`. Filtered strictly to own department on `My dept`.
    - **Overdue** (`overdue=1`): active tasks with `due_date < today IST`.
- **Keyboard navigation (`useDropdownKeyboard`):** All custom dropdowns (`MemberSearchSelect`, `EventSearchSelect`, and every `MultiCheckDropdown` filter) support:
  - `ArrowDown` / `ArrowUp` (even straight from the closed trigger button) to open and cycle highlighted enabled items with smooth scrolling,
  - `Enter` to select a member/event or toggle a filter checkbox without submitting outer forms accidentally,
  - `Escape` to close the popover and return focus to the trigger button.

---

## 8. Task Details View (`/tasks/[id]`) & Related CMS Pages

### 8.1 Inside `/tasks/[id]` (`task-detail-view.tsx`)

- **Header summary:** ID, status pill, `Awaiting Dept Triage` badge (if applicable), priority, department, clickable Event chip (uses `eventTasksHref`), due date / `OVERDUE` banner, title, brief/description, Assigned, `Suggested` (when awaiting Dept Lead approval, visible to target Lead / Creator / Board / Coordinator), Buddy, Created by, and Closed/Cancelled by + timestamp in IST.
- **Lock banners:** Explains `done` permanent lock or `cancelled` read-only lock (`Reopen task to open` shown below if `canReopenTask` allows).
- **Latest deliverable card:** Displays latest `review_note`, submission timestamp, and clickable `review_url`.
- **Open pool & triage section:** Shows `Interested (N)` assignee candidates (to target Lead / Coordinator / Board), `Claim task`, `Show interest`, `Approve <Name>`, `Open to claim`, and `Assign…`.
- **Task buddy volunteer section (`buddy === null` while active):** Shows `Show interest to be buddy` (to non-assignee viewers) and `Volunteers to be buddy (N)` with one-click **`Assign as buddy`** when allowed.
- **Assignee controls (`in_progress` + `assignee === me`):** Side-by-side **Submit work for review** and **Release task** (with mandatory reason).
- **Dept Lead self-close notice:** Clear explanation when a Dept Lead is assigned a task created by someone else and must wait for the creator/Board to close it.
- **Review & manage controls:** Optional/required comment box + valid decision buttons (`Approve & close (done)`, `Request changes`, `Un-assign to open`, `Cancel task`, or `Reopen task to open`).
- **Task settings & assignment (`Edit task` drawer):** Collapsible editor enforcing department-filtered Assignee rules, cross-dept Suggestion copy when editing cross-dept as another Lead, and `canChangeBuddy` lock.
- **Tracker updates timeline (`task_updates`):** Newest-first activity feed (`Claimed`, `Assigned`, `Opened to claim`, `Self-released`, `Submitted for review`, `Changes requested`, `Un-assigned`, `Approved & closed`, `Cancelled`, `Reopened`, `Note`, `Follow-up`) with an inline composer (`Post note` / buddy `Post follow-up`) while active.

### 8.2 CMS Pages Connected to Tasks (Stage 5)

| Route | Integration |
|---|---|
| **`/` (Dashboard)** | Dedicated **Tasks** section with role-tailored clickable stat cards (`My active tasks` inclusive of assignee + buddy → `/tasks?tab=mine`, `Needs review` → `/tasks?tab=review`, and scope-matched `Overdue` → `/tasks?tab=...&overdue=1`). |
| **`/events/[id]`** | Shows **`View event tasks (N) →`** linking via `eventTasksHref()` to `/tasks?tab=all&event=<id>` (Board/Leads) or `/tasks?tab=events&event=<id>` (Coordinators) so active event jobs appear immediately instead of getting hidden by default tab filters. |
| **`/admins`** | Unified People directory capturing `display_name`, `cms_role`, and `department` (`Board` + 6 depts) with batch saving. |
| **`/activity`** | Friendly entity names (`task`, `club profile`, `event coordinator`, `task interest`, `task update`) resolving task titles, event names, and member handles instead of raw table names & IDs. |

---

## 9. Database & Testing Architecture Quick Reference

- **Migration [0023_tasks.sql](../supabase/migrations/0023_tasks.sql):**
  - **Tables:** `task_profiles`, `event_coordinators`, `tasks`, `task_interests`, `task_updates` (all with RLS enabled, `t_audit` triggers, and `NOTIFY pgrst, 'reload schema'`).
  - **Core RPCs:** `create_event_with_coordinators`, `list_task_events`, `event_task_count`, `create_task`, `update_task_details`, `assign_task_buddy`, `toggle_task_interest`, `toggle_buddy_interest`, `open_task_for_claiming`, `claim_task`, `release_task`, `submit_task_for_review`, `review_task`, `add_task_note`.
- **Local Docker Testing (`npm run dev:local`):**
  - `scripts/local-pg.mjs` clones the latest local production snapshot (`backups/*.json`) into Docker Postgres (`127.0.0.1:5439/fable_local`) + PostgREST (`127.0.0.1:54392`).
  - `scripts/dev-local.mjs` + `scripts/local-supabase-proxy.mjs` run a local auth/REST proxy (`:54391`) and Next.js dev server (`http://localhost:3006`) with the dev-only `LocalPersonaBar` persona switcher and zero cloud traffic.
- **Automated Tests:**
  - **Unit suite (`npm test`):** `tests/tasks.test.ts`, `tests/admins.test.ts`, `tests/roles.test.ts` (pure domain logic in `src/lib/tasks.ts`, `src/lib/admins.ts`, `src/lib/roles.ts`).
  - **Postgres integration suite (`LIVE=1 DATABASE_URL=... tests/live/tasks.live.test.ts`):** Tests RLS policies, concurrent `claim_task` race locking, role escalation prevention, self-coordinator triggers, triage/suggestion flows, self-close lock, reopen rules, buddy interest, and `done` immutability inside rolled-back transactions.
