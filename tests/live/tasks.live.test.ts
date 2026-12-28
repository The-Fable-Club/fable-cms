// LIVE (local Docker Postgres OR staging): proves migration 0023 enforces all Task Manager
// rules, Board/Lead escalation guards, creator new-event coordinator rule, dept triage (Show Interest),
// Dept Lead self-close lock, Event Coordinator full scope, cancelled reopen rules, and immutability.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { loadEnv } from "../../scripts/env-file.mjs";

loadEnv();
const RAW_DB = process.env.DATABASE_URL;
const HAS_DB = Boolean(RAW_DB);

const isLoopback = (raw: string) => {
  try {
    const h = new URL(raw).hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
  } catch {
    return false;
  }
};

function makeClient() {
  const url = new URL(RAW_DB!);
  const local = isLoopback(RAW_DB!);
  if (!local) url.searchParams.delete("sslmode");
  return new pg.Client({
    connectionString: url.toString(),
    ssl: local ? false : { rejectUnauthorized: false },
  });
}

const U = {
  board: "00000000-0000-4000-8000-000000000901",
  webLead: "00000000-0000-4000-8000-000000000902",
  opsLead: "00000000-0000-4000-8000-000000000903",
  webMem: "00000000-0000-4000-8000-000000000904",
  webMem2: "00000000-0000-4000-8000-000000000905",
  opsMem: "00000000-0000-4000-8000-000000000906",
  coordMem: "00000000-0000-4000-8000-000000000907",
  cmsAdminMember: "00000000-0000-4000-8000-000000000908",
  cmsCreator: "00000000-0000-4000-8000-000000000909",
  nobody: "00000000-0000-4000-8000-000000000999",
};

type Who = keyof typeof U | "anon";

let client: pg.Client;
let evId: number;
let otherEvId: number;

async function as(who: Who, sql: string, params: unknown[] = []) {
  await client.query("savepoint s");
  try {
    if (who === "anon") {
      await client.query("set local role anon");
      await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "anon" })]);
    } else {
      await client.query("set local role authenticated");
      await client.query(
        "select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: U[who], role: "authenticated" }), U[who]],
      );
    }
    const r = await client.query(sql, params);
    await client.query("reset role");
    await client.query("release savepoint s");
    await client.query("select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true)");
    return { ok: true as const, rows: r.rows, count: r.rowCount ?? 0 };
  } catch (e) {
    await client.query("rollback to savepoint s");
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true)");
    return { ok: false as const, error: (e as Error).message, rows: [], count: 0 };
  }
}

beforeAll(async () => {
  if (!HAS_DB) return;
  client = makeClient();
  await client.connect();
  await client.query("begin");

  const seedUsers: [string, string, "member" | "creator" | "admin" | "owner", string | null][] = [
    [U.board, "zz-t-board", "owner", "Board"],
    [U.webLead, "zz-t-web-lead", "owner", "Web Development"], // owner + dept = Dept Lead (NOT Board)!
    [U.opsLead, "zz-t-ops-lead", "admin", "Operations"],
    [U.webMem, "zz-t-web-mem", "member", "Web Development"],
    [U.webMem2, "zz-t-web-mem-2", "member", "Web Development"],
    [U.opsMem, "zz-t-ops-mem", "member", "Operations"],
    [U.coordMem, "zz-t-coord-mem", "member", "Creative & Communications"],
    [U.cmsAdminMember, "zz-t-cms-admin", "admin", null], // unassigned dept -> acts as Member in Tasks!
    [U.cmsCreator, "zz-t-cms-creator", "creator", "Finance"],
  ];

  for (const [id, name, cmsRole, dept] of seedUsers) {
    await client.query(
      `insert into auth.users (id, instance_id, aud, role, email) values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2)`,
      [id, `${name}@example.com`],
    );
    await client.query(
      `insert into auth.identities (user_id, provider, provider_id, identity_data) values ($1, 'github', $2, $3::jsonb)`,
      [id, name, JSON.stringify({ user_name: name, sub: name })],
    );
    await client.query(`insert into public.admins (github_username, role, added_by) values ($1, $2, 'live-test')`, [name, cmsRole]);
    await client.query(`update public.task_profiles set department = $2, display_name = $3 where github_username = $1`, [name, dept, name]);
  }

  evId = (
    await client.query(
      `insert into public.events (slug, title, kind, date_mode, start_date, time_mode, time_text, venue_mode, venue, seats_mode, apply_mode, summary, draft)
       values ('zz-task-ev', 'ZZ Task Event', 'Workshop', 'exact', '2027-01-10', 'tba', '', 'tba', '', 'open', 'none', 'test', true) returning id`,
    )
  ).rows[0].id;
  otherEvId = (
    await client.query(
      `insert into public.events (slug, title, kind, date_mode, start_date, time_mode, time_text, venue_mode, venue, seats_mode, apply_mode, summary, draft)
       values ('zz-task-ev-2', 'ZZ Task Event 2', 'Workshop', 'exact', '2027-01-12', 'tba', '', 'tba', '', 'open', 'none', 'test', true) returning id`,
    )
  ).rows[0].id;

  await client.query(`insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-t-coord-mem', 'live-test')`, [evId]);
});

afterAll(async () => {
  if (!HAS_DB || !client) return;
  await client.query("rollback");
  await client.end();
});

describe.skipIf(!HAS_DB)("task manager database rules (0023)", () => {
  it("enforces role_rank, protects Board from non-owner escalation, and isolates members from events/admins", async () => {
    // webMem has cmsRole = 'member': role_rank() = 1 (existing CMS rules preserved)
    expect((await as("webMem", `select public.role_rank() r`)).rows[0]).toEqual({ r: 1 });
    expect((await as("webMem", `select 1 from public.events`)).count).toBe(0);
    expect((await as("webMem", `select 1 from public.members`)).count).toBe(0);
    expect((await as("webMem", `select 1 from public.admins`)).count).toBe(0);
    // Derived task roles match (cms_role, department): owner + dept = lead, Board only if dept = 'Board'
    expect((await as("board", `select public.my_task_role() r`)).rows[0].r).toBe("board");
    expect((await as("webLead", `select public.my_task_role() r`)).rows[0].r).toBe("lead");
    expect((await as("opsLead", `select public.my_task_role() r`)).rows[0].r).toBe("lead");
    expect((await as("cmsAdminMember", `select public.my_task_role() r`)).rows[0].r).toBe("member");
    expect((await as("cmsCreator", `select public.my_task_role() r`)).rows[0].r).toBe("member");
    // Web Lead picking Operations + Ops member creates task IN OPERATIONS TRIAGE with suggested_assignee (NOT direct assign!),
    // Ops Lead CAN approve/assign them or open to claim (which clears suggested_assignee); Web Lead cannot force-approve own suggestion!
    const crossSug = await as("webLead", `select public.create_task('Cross Dept Suggested', '', 'Operations', 'zz-t-ops-mem', null, null, 'normal', null, null) r`);
    expect(crossSug.rows[0].r.ok).toBe(true);
    expect(crossSug.rows[0].r.task.status).toBe("open");
    expect(crossSug.rows[0].r.task.assignee).toBeNull();
    expect(crossSug.rows[0].r.task.suggested_assignee).toBe("zz-t-ops-mem");
    expect(crossSug.rows[0].r.task.is_claimable).toBe(false);
    const crossSugId = Number(crossSug.rows[0].r.task.id);
    // Web Lead trying to convert suggestion to direct assign stays in open triage:
    const stillTriage = await as("webLead", `select public.update_task_details($1, 'Cross Dept Suggested', '', 'Operations', 'zz-t-ops-mem', null, null, 'normal', null) r`, [crossSugId]);
    expect(stillTriage.rows[0].r.task.status).toBe("open");
    expect(stillTriage.rows[0].r.task.assignee).toBeNull();
    expect(stillTriage.rows[0].r.task.suggested_assignee).toBe("zz-t-ops-mem");
    // Dept Lead CAN attach/change event on existing task; assign_task_buddy & metadata edit preserve suggested_assignee!
    const movedEv = await as("webLead", `select public.update_task_details($1, 'Cross Dept Suggested Renamed', '', 'Operations', 'zz-t-ops-mem', null, $2, 'normal', null) r`, [crossSugId, evId]);
    expect(movedEv.rows[0].r.ok).toBe(true);
    expect(Number(movedEv.rows[0].r.task.event_id)).toBe(Number(evId));
    const metaKeepSug = await as("opsLead", `select public.update_task_details($1, 'Cross Dept Suggested v2', '', 'Operations', null, null, $2, 'high', null) r`, [crossSugId, evId]);
    expect(metaKeepSug.rows[0].r.ok).toBe(true);
    expect(metaKeepSug.rows[0].r.task.suggested_assignee).toBe("zz-t-ops-mem");
    const buddyKeepSug = await as("opsLead", `select public.assign_task_buddy($1, 'zz-t-web-mem') r`, [crossSugId]);
    expect(buddyKeepSug.rows[0].r.ok).toBe(true);
    expect(buddyKeepSug.rows[0].r.task.buddy).toBe("zz-t-web-mem");
    expect(buddyKeepSug.rows[0].r.task.suggested_assignee).toBe("zz-t-ops-mem");
    // Multi-event coordinator CAN move task between coordinated events, blocked from non-coordinated event:
    await client.query(`insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-t-coord-mem', 'live-test') on conflict do nothing`, [otherEvId]);
    const coordTask = Number((await as("coordMem", `select public.create_task('Coord Move Task', '', null, null, null, $1, 'normal', null, null) r`, [evId])).rows[0].r.task.id);
    const coordMoved = await as("coordMem", `select public.update_task_details($1, 'Coord Move Task', '', null, null, null, $2, 'normal', null) r`, [coordTask, otherEvId]);
    expect(coordMoved.rows[0].r.ok).toBe(true);
    expect(Number(coordMoved.rows[0].r.task.event_id)).toBe(Number(otherEvId));
    // Ops Lead approves suggested assignee -> moves to in_progress & clears suggested_assignee:
    const opsApproved = await as("opsLead", `select public.update_task_details($1, 'Cross Dept Suggested', '', 'Operations', 'zz-t-ops-mem', null, null, 'normal', null) r`, [crossSugId]);
    expect(opsApproved.rows[0].r.ok).toBe(true);
    expect(opsApproved.rows[0].r.task.status).toBe("in_progress");
    expect(opsApproved.rows[0].r.task.assignee).toBe("zz-t-ops-mem");
    expect(opsApproved.rows[0].r.task.suggested_assignee).toBeNull();
    expect((await as("webLead", `select public.create_task('Mismatch Dept', '', 'Operations', 'zz-t-web-mem', null, null, 'normal', null, null) r`)).rows[0].r.ok).toBe(false);
    expect((await as("webLead", `select public.create_task('Club Cross Force', '', null, 'zz-t-ops-mem', null, null, 'normal', null, null) r`)).rows[0].r.ok).toBe(false);
    // CMS admin can add a member via 0021 policy, and update non-Board profiles, but CANNOT grant Board or edit owner
    expect((await as("cmsAdminMember", `insert into public.admins (github_username, role, added_by) values ('zz-new-mem', 'member', 'zz-t-cms-admin')`)).ok).toBe(true);
    expect((await as("cmsAdminMember", `update public.task_profiles set display_name = 'New Mem', department = 'Operations' where github_username = 'zz-new-mem'`)).ok).toBe(true);
    expect((await as("cmsAdminMember", `update public.task_profiles set department = 'Board' where github_username = 'zz-t-cms-admin'`)).ok).toBe(false);
    expect((await as("cmsAdminMember", `update public.task_profiles set display_name = 'Hacked' where github_username = 'zz-t-board'`)).ok).toBe(false);
  });

  it("lets creator add coordinators ONLY when creating a new draft event, not when modifying existing drafts", async () => {
    const newRow = {
      slug: "zz-creator-new-ev",
      title: "Creator New Event",
      kind: "Workshop",
      phase: 1,
      date_mode: "tba",
      time_mode: "tba",
      venue_mode: "tba",
      seats_mode: "open",
      apply_mode: "none",
      summary: "Draft event",
      description: "",
      highlights: ["One"],
      art: "sprouts",
      media_ids: [],
      hub: [],
      archived: false,
      draft: true,
      od_slots: [],
    };
    // Creator CAN create a new draft event with up to 2 coordinators atomically
    const created = await as(
      "cmsCreator",
      `select public.create_event_with_coordinators($1::jsonb, $2::text[]) r`,
      [JSON.stringify(newRow), ["zz-t-web-mem", "zz-t-ops-mem"]],
    );
    expect(created.rows[0].r.ok).toBe(true);
    const createdEvId = Number(created.rows[0].r.id);
    const coords = await as("cmsCreator", `select github_username from public.event_coordinators where event_id = $1 order by github_username`, [createdEvId]);
    expect(coords.rows.map((x) => x.github_username)).toEqual(["zz-t-ops-mem", "zz-t-web-mem"]);

    // Creator CANNOT add THEMSELVES as event coordinator when creating a new event; Admin CAN add themselves
    const badSelf = await as(
      "cmsCreator",
      `select public.create_event_with_coordinators($1::jsonb, $2::text[]) r`,
      [JSON.stringify({ ...newRow, slug: "zz-creator-self-coord" }), ["zz-t-cms-creator"]],
    );
    expect(badSelf.rows[0].r.ok).toBe(false);
    const adminSelf = await as(
      "cmsAdminMember",
      `select public.create_event_with_coordinators($1::jsonb, $2::text[]) r`,
      [JSON.stringify({ ...newRow, slug: "zz-admin-self-coord", draft: false }), ["zz-t-cms-admin"]],
    );
    expect(adminSelf.rows[0].r.ok).toBe(true);
    // list_task_events returns date metadata for Open/Drafts/Completed grouping
    const listedEv = await as("webMem", `select id, draft, date_mode from public.list_task_events()`);
    expect(listedEv.ok).toBe(true);
    expect(listedEv.rows.some((r) => r.date_mode === "tba" || r.date_mode === "exact")).toBe(true);

    // Creator CANNOT take a new event live
    const badLive = await as(
      "cmsCreator",
      `select public.create_event_with_coordinators($1::jsonb, '{}') r`,
      [JSON.stringify({ ...newRow, slug: "zz-creator-bad-live", draft: false })],
    );
    expect(badLive.rows[0].r.ok).toBe(false);

    // Creator CANNOT add or remove coordinators on an ALREADY EXISTING draft (otherEvId)
    expect((await as("cmsCreator", `insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-t-web-mem', 'x')`, [otherEvId])).ok).toBe(false);
    expect((await as("cmsCreator", `delete from public.event_coordinators where event_id = $1`, [createdEvId])).count).toBe(0);

    // Admin CAN modify coordinators on existing events (max 2 enforced)
    expect((await as("cmsAdminMember", `insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-t-web-mem', 'x')`, [evId])).ok).toBe(true);
    const third = await as("cmsAdminMember", `insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-t-ops-mem', 'x')`, [evId]);
    expect(third.ok).toBe(false);
    expect(third.error).toMatch(/at most 2/);
    expect((await as("cmsAdminMember", `delete from public.event_coordinators where event_id = $1 and github_username = 'zz-t-web-mem'`, [evId])).count).toBe(1);
  });

  it("blocks anon and rank-0 strangers completely", async () => {
    expect((await as("anon", `select * from public.tasks`)).ok).toBe(false);
    expect((await as("anon", `select public.claim_task(1)`)).ok).toBe(false);
    expect((await as("nobody", `select * from public.tasks`)).rows).toEqual([]);
    expect((await as("nobody", `select * from public.task_profiles`)).rows).toEqual([]);
    expect((await as("nobody", `select public.create_task('Bad', '', null, null, null, null, 'normal', null, null) r`)).rows[0].r.ok).toBe(false);
  });

  it("enforces dept triage (Show Interest vs Claim) and resets to triage on un-assign or self-release", async () => {
    // Board creates an unassigned task for Web Dev -> starts is_claimable = false!
    const tRes = await as("board", `select public.create_task('Web Triage Task', '', 'Web Development', null, null, null, 'normal', null, null) r`);
    const tid = Number(tRes.rows[0].r.task.id);
    expect(tRes.rows[0].r.task.is_claimable).toBe(false);

    // Web Dev member CANNOT claim yet; ONLY Web Dev members can show interest (Board & Ops Lead cannot!)
    expect((await as("webMem", `select public.claim_task($1) r`, [tid])).rows[0].r.ok).toBe(false);
    expect((await as("opsMem", `select public.toggle_task_interest($1) r`, [tid])).rows[0].r.ok).toBe(false); // wrong dept
    expect((await as("opsLead", `select public.toggle_task_interest($1) r`, [tid])).rows[0].r.ok).toBe(false); // other dept lead
    expect((await as("board", `select public.toggle_task_interest($1) r`, [tid])).rows[0].r.ok).toBe(false); // board
    expect((await as("webMem", `select public.toggle_task_interest($1) r`, [tid])).rows[0].r.interested).toBe(true);
    expect((await as("webMem2", `select public.toggle_task_interest($1) r`, [tid])).rows[0].r.interested).toBe(true);

    // Web Dev Lead sees both interested members; plain member only sees self
    expect((await as("webLead", `select github_username from public.task_interests where task_id = $1`, [tid])).count).toBe(2);
    expect((await as("webMem", `select github_username from public.task_interests where task_id = $1`, [tid])).count).toBe(1);

    // Neither Ops Lead nor Board can open Web Dev's task for claiming; ONLY Web Dev Lead (or coordinator) CAN!
    expect((await as("opsLead", `select public.open_task_for_claiming($1) r`, [tid])).rows[0].r.ok).toBe(false);
    expect((await as("board", `select public.open_task_for_claiming($1) r`, [tid])).rows[0].r.ok).toBe(false);
    expect((await as("webLead", `select public.open_task_for_claiming($1) r`, [tid])).rows[0].r.ok).toBe(true);

    // Buddy interest (toggle_buddy_interest): visible task with no buddy lets non-assignee volunteer, blocks assignee & hidden tasks
    expect((await as("webMem2", `select public.toggle_buddy_interest($1) r`, [tid])).rows[0].r.interested).toBe(true);
    expect((await as("webMem2", `select kind from public.task_interests where task_id = $1 and github_username = 'zz-t-web-mem-2' order by kind`, [tid])).rows.map((x) => x.kind)).toEqual(["assignee", "buddy"]);
    expect((await as("opsMem", `select public.toggle_buddy_interest($1) r`, [tid])).rows[0].r.ok).toBe(false); // opsMem cannot see Web Dev pool task

    // Now webMem claims it -> self cannot volunteer as buddy, opsMem cannot see it; Lead assigns buddy clears buddy interests!
    expect((await as("webMem", `select public.claim_task($1) r`, [tid])).rows[0].r.ok).toBe(true);
    expect((await as("webMem", `select public.toggle_buddy_interest($1) r`, [tid])).rows[0].r.ok).toBe(false);
    expect((await as("webLead", `select public.update_task_details($1, 'Web Triage Task', '', 'Web Development', 'zz-t-web-mem', 'zz-t-web-mem-2', null, 'normal', null) r`, [tid])).rows[0].r.ok).toBe(true);
    expect((await as("webLead", `select 1 from public.task_interests where task_id = $1 and kind = 'buddy'`, [tid])).count).toBe(0);
    const released = await as("webMem", `select public.release_task($1, 'Cannot finish this week') r`, [tid]);
    expect(released.rows[0].r.ok).toBe(true);
    expect(released.rows[0].r.task.is_claimable).toBe(false);

    // Club-wide open task (dept = null) starts and stays is_claimable = true even after release
    const clubTid = Number((await as("board", `select public.create_task('Club Open', '', null, null, null, null, 'normal', null, null) r`)).rows[0].r.task.id);
    expect((await as("opsMem", `select public.claim_task($1) r`, [clubTid])).rows[0].r.ok).toBe(true);
    const clubRel = await as("opsMem", `select public.release_task($1, 'Handing back') r`, [clubTid]);
    expect(clubRel.rows[0].r.task.is_claimable).toBe(true);
  });

  it("enforces Dept Lead self-close lock, Event Coordinator full scope on event, cancelled reopen, and done immutability", async () => {
    // Board assigns task to zz-t-web-lead: zz-t-web-lead CANNOT close, edit, or change buddy!
    const leadAssigned = Number((await as("board", `select public.create_task('Lead Task', 'Brief', 'Web Development', 'zz-t-web-lead', 'zz-t-ops-mem', null, 'normal', null, null) r`)).rows[0].r.task.id);
    expect((await as("webLead", `select public.submit_task_for_review($1, 'Done it', 'https://example.com/pr') r`, [leadAssigned])).rows[0].r.ok).toBe(true);
    expect((await as("webLead", `select public.review_task($1, 'approve', 'self close') r`, [leadAssigned])).rows[0].r.ok).toBe(false);
    expect((await as("webLead", `select public.update_task_details($1, 'Lead Task', 'Brief', 'Web Development', 'zz-t-web-lead', null, null, 'normal', null) r`, [leadAssigned])).rows[0].r.ok).toBe(false);
    // Creator (board) closes it -> permanently immutable!
    expect((await as("board", `select public.review_task($1, 'approve', 'Looks good') r`, [leadAssigned])).rows[0].r.ok).toBe(true);
    expect((await as("board", `select public.review_task($1, 'reopen', 'nope') r`, [leadAssigned])).rows[0].r.ok).toBe(false);
    expect((await as("board", `select public.add_task_note($1, 'late note', null) r`, [leadAssigned])).rows[0].r.ok).toBe(false);

    // Event Coordinator CAN close tasks on their event (even if assigned to them), zero outside their event
    const evTask = Number((await as("board", `select public.create_task('Ev Shift Sheet', '', 'Creative & Communications', 'zz-t-coord-mem', null, $1, 'normal', null, null) r`, [evId])).rows[0].r.task.id);
    expect((await as("coordMem", `select public.submit_task_for_review($1, 'Sheet ready', 'https://example.com/s') r`, [evTask])).rows[0].r.ok).toBe(true);
    expect((await as("coordMem", `select public.review_task($1, 'approve', 'Done') r`, [evTask])).rows[0].r.ok).toBe(true);

    // Cancelled reopen rule (L60): creator, closer, board, target dept lead, or coordinator can reopen
    const cancelTask = Number((await as("board", `select public.create_task('Cancel Test', '', 'Web Development', 'zz-t-web-mem', null, null, 'normal', null, null) r`)).rows[0].r.task.id);
    expect((await as("webLead", `select public.review_task($1, 'cancel', 'Paused') r`, [cancelTask])).rows[0].r.ok).toBe(true);
    // Unrelated opsLead CANNOT reopen Web Dev task; webLead (closer + dept lead) CAN!
    expect((await as("opsLead", `select public.review_task($1, 'reopen', '') r`, [cancelTask])).rows[0].r.ok).toBe(false);
    expect((await as("webLead", `select public.review_task($1, 'reopen', 'Back on') r`, [cancelTask])).rows[0].r.ok).toBe(true);
  });

  it("refuses strangers to a task when a NULL column makes the check unknown, and survives removed people", async () => {
    const tid = Number((await as("board", `select public.create_task('Ops Triage', '', 'Operations', null, null, null, 'normal', null, null) r`)).rows[0].r.task.id);
    expect((await as("webMem", `select public.add_task_note($1, 'sneaky', null) r`, [tid])).rows[0].r.ok).toBe(false);
    const clubWide = Number((await as("board", `select public.create_task('Club Triage', '', null, null, null, null, 'normal', null, null) r`)).rows[0].r.task.id);
    await client.query(`update public.tasks set is_claimable = false where id = $1`, [clubWide]);
    expect((await as("webLead", `select public.open_task_for_claiming($1) r`, [clubWide])).rows[0].r.ok).toBe(false);
    expect((await as("webMem", `select public.toggle_task_interest($1) r`, [clubWide])).rows[0].r.ok).toBe(false);

    // moving a triage task drops the old department's interest
    expect((await as("opsMem", `select public.toggle_task_interest($1) r`, [tid])).rows[0].r.ok).toBe(true);
    expect((await as("board", `select public.update_task_details($1, 'Ops Triage', '', 'Web Development', null, null, null, 'normal', null) r`, [tid])).rows[0].r.ok).toBe(true);
    expect((await as("board", `select 1 from public.task_interests where task_id = $1`, [tid])).count).toBe(0);

    // a buddy who has since left the CMS does not block editing the task
    await client.query(`update public.tasks set buddy = 'zz-gone' where id = $1`, [tid]);
    expect((await as("board", `select public.update_task_details($1, 'Renamed', '', 'Web Development', 'zz-t-web-mem', 'zz-gone', null, 'normal', null) r`, [tid])).rows[0].r.ok).toBe(true);
  });

  it("changes an existing event's coordinators all at once, under the caller's rights", async () => {
    const set = (who: Who, names: string[]) => as(who, `select public.set_event_coordinators($1, $2::text[])`, [evId, names]);
    const list = async () =>
      (await client.query(`select github_username from public.event_coordinators where event_id = $1 order by 1`, [evId])).rows.map((r) => r.github_username);
    expect((await set("cmsAdminMember", ["zz-t-web-mem", "zz-t-ops-mem"])).ok).toBe(true);
    expect(await list()).toEqual(["zz-t-ops-mem", "zz-t-web-mem"]);
    expect((await set("cmsAdminMember", ["zz-t-web-mem", "zz-nobody"])).ok).toBe(false);
    expect(await list()).toEqual(["zz-t-ops-mem", "zz-t-web-mem"]);
    expect((await set("cmsCreator", ["zz-t-web-mem"])).ok).toBe(true); // RLS: deletes and inserts nothing
    expect(await list()).toEqual(["zz-t-ops-mem", "zz-t-web-mem"]);
    expect((await set("cmsAdminMember", ["zz-t-coord-mem"])).ok).toBe(true);
    expect(await list()).toEqual(["zz-t-coord-mem"]);
  });

  it("handles concurrent claim_task race cleanly (exactly one winner)", async () => {
    if (!isLoopback(RAW_DB!)) return;
    const c1 = makeClient();
    const c2 = makeClient();
    await Promise.all([c1.connect(), c2.connect()]);
    let raceTaskId: number | null = null;
    try {
      const created = await c1.query(
        `insert into public.tasks (title, department, status, is_claimable, created_by)
         values ('zz-race-task', null, 'open', true, 'sharann-del') returning id`,
      );
      raceTaskId = created.rows[0].id;
      const claimAs = async (c: pg.Client, uid: string) => {
        await c.query("begin");
        await c.query("set local role authenticated");
        await c.query(
          "select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
          [JSON.stringify({ sub: uid, role: "authenticated" }), uid],
        );
        const r = await c.query(`select public.claim_task($1) r`, [raceTaskId]);
        await c.query("commit");
        return r.rows[0].r as { ok: boolean };
      };
      const uid1 = (await c1.query(`select id::text from auth.users limit 1 offset 0`)).rows[0].id;
      const uid2 = (await c1.query(`select id::text from auth.users limit 1 offset 1`)).rows[0].id;
      const [r1, r2] = await Promise.all([claimAs(c1, uid1), claimAs(c2, uid2)]);
      expect([r1, r2].filter((r) => r.ok).length).toBe(1);
    } finally {
      if (raceTaskId) await c1.query(`delete from public.tasks where id = $1`, [raceTaskId]);
      await Promise.all([c1.end(), c2.end()]);
    }
  });

  it("enforces import_tasks_batch (Board-only guard, partial commit, exact duplicate rollback, and cancelled reopen conflict lock)", async () => {
    // Make zz-t-web-lead also coordinate evId to verify the 0024 create_task not v_is_coord club-wide fix
    await client.query(`insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-t-web-lead', 'live-test') on conflict do nothing`, [evId]);
    const coordClubWideCreate = await as(
      "webLead",
      `select public.create_task('Club Wide Coord Lead Single', '', null, 'zz-t-ops-mem', null, $1, 'normal', '2027-02-06', null) r`,
      [evId],
    );
    expect(coordClubWideCreate.rows[0].r.ok).toBe(true);

    // Mass import is currently restricted to Board members only
    expect((await as("webLead", `select public.import_tasks_batch('[]'::jsonb) r`)).rows[0].r).toEqual({
      ok: false,
      message: "Only Board members can mass-import tasks right now.",
    });
    expect((await as("coordMem", `select public.import_tasks_batch('[]'::jsonb) r`)).rows[0].r).toEqual({
      ok: false,
      message: "Only Board members can mass-import tasks right now.",
    });

    const batch = [
      { row_number: 2, title: "Batch  Valid   Open", description: "First", department: "Web Development", assignee: "zz-t-web-mem", buddy: null, event_id: evId, priority: "high", due_date: "2027-02-01", is_claimable: null },
      // Same details except event_id = otherEvId -> NOT a duplicate!
      { row_number: 3, title: "Batch Valid Open", description: "Other event", department: "Web Development", assignee: "zz-t-web-mem", buddy: null, event_id: otherEvId, priority: "high", due_date: "2027-02-01", is_claimable: null },
      // Exact intra-batch duplicate of row 2 -> skipped cleanly without aborting other rows
      { row_number: 4, title: "Batch Valid Open", description: "Dup", department: "Web Development", assignee: "zz-t-web-mem", buddy: null, event_id: evId, priority: "high", due_date: "2027-02-01", is_claimable: null },
      // Board creating unassigned dept task starts open in dept triage (not directly claimable)
      { row_number: 5, title: "Board Dept Triage", description: "", department: "Operations", assignee: null, buddy: null, event_id: otherEvId, priority: "normal", due_date: "2027-02-05", is_claimable: true },
      // Club-wide unassigned task opens to claim pool
      { row_number: 6, title: "Club Wide Board Open", description: "", department: null, assignee: null, buddy: null, event_id: evId, priority: "normal", due_date: "2027-02-06", is_claimable: null },
      // Invalid Board department -> skipped
      { row_number: 7, title: "Invalid Board Dept", description: "", department: "Board", assignee: null, buddy: null, event_id: evId, priority: "normal", due_date: null, is_claimable: null },
      // Dept/assignee mismatch -> skipped
      { row_number: 8, title: "Mismatch Person", description: "", department: "Operations", assignee: "zz-t-web-mem", buddy: null, event_id: evId, priority: "normal", due_date: null, is_claimable: null },
    ];

    const res = await as("board", `select public.import_tasks_batch($1::jsonb) r`, [JSON.stringify(batch)]);
    expect(res.ok).toBe(true);
    const payload = res.rows[0].r as {
      ok: boolean;
      created: { row_number: number; task: { id: number; status: string; assignee: string | null; is_claimable: boolean } }[];
      skipped: { row_number: number; stage: string; reason: string }[];
    };
    expect(payload.ok).toBe(true);
    expect(payload.created.map((c) => c.row_number)).toEqual([2, 3, 5, 6]);
    expect(payload.skipped.map((s) => s.row_number)).toEqual([4, 7, 8]);
    expect(payload.skipped[0].stage).toBe("duplicate");
    expect(payload.created.find((c) => c.row_number === 5)!.task.is_claimable).toBe(false);
    expect(payload.created.find((c) => c.row_number === 6)!.task.is_claimable).toBe(true);

    // Verify rolled-back intra-batch duplicate row 4 did NOT leave ghost audit_log entries
    const auditGhost = await client.query(`select 1 from public.audit_log where entity = 'tasks' and detail ->> 'description' = 'Dup'`);
    expect(auditGhost.rowCount).toBe(0);

    // Plain non-coordinator creator/member, rank-0 stranger, anon, and >250 batch cap rejected
    expect((await as("cmsCreator", `select public.import_tasks_batch('[]'::jsonb) r`)).rows[0].r.ok).toBe(false);
    expect((await as("nobody", `select public.import_tasks_batch('[]'::jsonb) r`)).rows[0].r.ok).toBe(false);
    expect((await as("anon", `select public.import_tasks_batch('[]'::jsonb)`)).ok).toBe(false);
    const over250 = Array.from({ length: 251 }, (_, i) => ({ row_number: i + 1, title: `Over ${i}` }));
    expect((await as("board", `select public.import_tasks_batch($1::jsonb) r`, [JSON.stringify(over250)])).rows[0].r.ok).toBe(false);

    // Cancelled reopen conflict lock:
    // 1. Cancel task created for row 2, re-import exact replacement, then verify old cancelled task cannot reopen!
    const oldId = Number(payload.created.find((c) => c.row_number === 2)!.task.id);
    expect((await as("board", `select public.review_task($1, 'cancel', 'Replaced') r`, [oldId])).rows[0].r.ok).toBe(true);
    const reimport = await as(
      "board",
      `select public.import_tasks_batch($1::jsonb) r`,
      [JSON.stringify([{ row_number: 1, title: "Batch Valid Open", description: "Replacement", department: "Web Development", assignee: "zz-t-web-mem", buddy: null, event_id: evId, priority: "high", due_date: "2027-02-01", is_claimable: null }])],
    );
    expect(reimport.rows[0].r.created).toHaveLength(1);
    const conflictCheck = await as("board", `select public.get_reopen_conflict_task_id($1) r`, [oldId]);
    expect(conflictCheck.rows[0].r.conflict).toBe(true);
    expect(conflictCheck.rows[0].r.visible_id).toBe(Number(reimport.rows[0].r.created[0].task.id));
    // Reopening old cancelled task is blocked!
    const blockedReopen = await as("board", `select public.review_task($1, 'reopen', 'Try reopen') r`, [oldId]);
    expect(blockedReopen.rows[0].r.ok).toBe(false);
    expect(blockedReopen.rows[0].r.message).toMatch(/Cannot reopen/);
    // Non-reopen-authorized member gets permission error (not conflict leak!)
    const unauthReopen = await as("webMem", `select public.review_task($1, 'reopen', 'Try') r`, [oldId]);
    expect(unauthReopen.rows[0].r.ok).toBe(false);
    expect(unauthReopen.rows[0].r.message).toMatch(/permission/i);
  });
});
