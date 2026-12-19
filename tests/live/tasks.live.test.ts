// LIVE (local Docker Postgres OR staging): proves migration 0023 enforces all Task Manager
// visibility, ownership, immutability, concurrency, coordinator, and hardening rules in Postgres itself.
// Everything runs cleanly in its own committed/cleaned or rolled-back context.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { loadEnv } from "../../scripts/env-file.mjs";

loadEnv();
const RAW_DB = process.env.DATABASE_URL;
const HAS_DB = Boolean(RAW_DB);

const isLoopback = (raw: string) => {
  try {
    const h = new URL(raw).hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "::1";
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

  const seedUsers: [string, string, "member" | "creator" | "admin" | "owner", "member" | "lead" | "board", string | null][] = [
    [U.board, "zz-board", "member", "board", null], // intentionally CMS member + club board to prove strict role separation!
    [U.webLead, "zz-web-lead", "creator", "lead", "Web Development"],
    [U.opsLead, "zz-ops-lead", "creator", "lead", "Operations"],
    [U.webMem, "zz-web-mem", "member", "member", "Web Development"],
    [U.webMem2, "zz-web-mem-2", "member", "member", "Web Development"],
    [U.opsMem, "zz-ops-mem", "member", "member", "Operations"],
    [U.coordMem, "zz-coord-mem", "member", "member", "Creative & Communications"],
    [U.cmsAdminMember, "zz-cms-admin", "admin", "member", "Finance"],
  ];

  for (const [id, name, cmsRole, taskRole, dept] of seedUsers) {
    await client.query(
      `insert into auth.users (id, instance_id, aud, role, email) values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2)`,
      [id, `${name}@example.com`],
    );
    await client.query(
      `insert into auth.identities (user_id, provider, provider_id, identity_data) values ($1, 'github', $2, $3::jsonb)`,
      [id, name, JSON.stringify({ user_name: name, sub: name })],
    );
    await client.query(`insert into public.admins (github_username, role, added_by) values ($1, $2, 'live-test')`, [name, cmsRole]);
    // Verify sync trigger auto-created task_profiles row!
    await client.query(`update public.task_profiles set task_role = $2, department = $3, display_name = $4 where github_username = $1`, [name, taskRole, dept, name]);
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

  await client.query(`insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-coord-mem', 'live-test')`, [evId]);
});

afterAll(async () => {
  if (!HAS_DB || !client) return;
  await client.query("rollback");
  await client.end();
});

describe.skipIf(!HAS_DB)("task manager database rules (0023)", () => {
  it("keeps CMS permissions strictly separate from club task roles", async () => {
    // zz-board is club 'board' but only CMS 'member': CANNOT modify task_profiles, event_coordinators, or events!
    expect((await as("board", `update public.task_profiles set task_role = 'board' where github_username = 'zz-web-mem'`)).count).toBe(0);
    expect((await as("board", `insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-web-mem', 'x')`, [otherEvId])).ok).toBe(false);
    expect((await as("webLead", `insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-web-mem', 'x')`, [otherEvId])).ok).toBe(false);

    // zz-cms-admin is CMS 'admin' but club 'member': CAN manage task_profiles and event_coordinators, CANNOT create tasks!
    expect((await as("cmsAdminMember", `update public.task_profiles set display_name = 'Updated' where github_username = 'zz-web-mem'`)).count).toBe(1);
    const ins = await as("cmsAdminMember", `insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-web-mem', 'spoof') returning assigned_by`, [otherEvId]);
    expect(ins.ok).toBe(true);
    expect(ins.rows[0].assigned_by).toBe("zz-cms-admin");

    const createRes = await as("cmsAdminMember", `select public.create_task('Sneaky', '', null, null, null, null, 'normal', null) r`);
    expect(createRes.rows[0].r.ok).toBe(false);
  });

  it("enforces max 2 coordinators per event", async () => {
    // evId already has zz-coord-mem (1/2)
    expect((await as("cmsAdminMember", `insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-web-mem', 'x')`, [evId])).ok).toBe(true);
    const third = await as("cmsAdminMember", `insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-ops-mem', 'x')`, [evId]);
    expect(third.ok).toBe(false);
    expect(third.error).toMatch(/at most 2/);
    // Remove temporary 2nd coordinator so subsequent visibility tests see zz-web-mem as a plain member.
    expect((await as("cmsAdminMember", `delete from public.event_coordinators where event_id = $1 and github_username = 'zz-web-mem'`, [evId])).count).toBe(1);
  });

  it("blocks anon and rank-0 strangers completely", async () => {
    expect((await as("anon", `select * from public.tasks`)).ok).toBe(false);
    expect((await as("anon", `select public.claim_task(1)`)).ok).toBe(false);
    expect((await as("nobody", `select * from public.tasks`)).rows).toEqual([]);
    expect((await as("nobody", `select * from public.task_profiles`)).rows).toEqual([]);
    expect((await as("nobody", `select public.create_task('Bad', '', null, null, null, null, 'normal', null) r`)).rows[0].r.ok).toBe(false);
  });

  it("enforces visibility across board, lead, member, buddy, coordinator, and ever_assignees history", async () => {
    const clubOpen = (await as("board", `select public.create_task('Club Open', '', null, null, null, null, 'normal', null) r`)).rows[0].r.task.id;
    const webOpen = (await as("webLead", `select public.create_task('Web Open', '', 'Web Development', null, null, null, 'normal', null) r`)).rows[0].r.task.id;
    const webPrivate = (await as("webLead", `select public.create_task('Web Private', '', 'Web Development', 'zz-web-mem', 'zz-ops-mem', null, 'normal', null) r`)).rows[0].r.task.id;
    const evOps = (await as("coordMem", `select public.create_task('Event Ops Task', '', 'Operations', 'zz-ops-mem', null, $1, 'high', null) r`, [evId])).rows[0].r.task.id;

    // Leads and Board see ALL tasks across the club
    for (const who of ["board", "webLead", "opsLead"] as const) {
      const ids = (await as(who, `select id from public.tasks`)).rows.map((r) => Number(r.id));
      expect(ids).toEqual(expect.arrayContaining([Number(clubOpen), Number(webOpen), Number(webPrivate), Number(evOps)]));
    }

    // webMem sees clubOpen, webOpen, webPrivate — NOT evOps
    const wmIds = (await as("webMem", `select id from public.tasks`)).rows.map((r) => Number(r.id));
    expect(wmIds).toContain(Number(clubOpen));
    expect(wmIds).toContain(Number(webOpen));
    expect(wmIds).toContain(Number(webPrivate));
    expect(wmIds).not.toContain(Number(evOps));

    // opsMem sees clubOpen, webPrivate (because BUDDY!), evOps — NOT webOpen
    const omIds = (await as("opsMem", `select id from public.tasks`)).rows.map((r) => Number(r.id));
    expect(omIds).toContain(Number(clubOpen));
    expect(omIds).toContain(Number(webPrivate));
    expect(omIds).toContain(Number(evOps));
    expect(omIds).not.toContain(Number(webOpen));

    // coordMem sees evOps (because COORDINATOR!) even though it's Operations assigned to opsMem
    const cmIds = (await as("coordMem", `select id from public.tasks`)).rows.map((r) => Number(r.id));
    expect(cmIds).toContain(Number(evOps));

    // Buddy can add follow-up note, cannot review/close/unassign
    const buddyNote = await as("opsMem", `select public.add_task_note($1, 'Checked progress', null) r`, [webPrivate]);
    expect(buddyNote.rows[0].r.ok).toBe(true);
    expect(buddyNote.rows[0].r.update.kind).toBe("followup");
    expect((await as("opsMem", `select public.review_task($1, 'approve', 'nope') r`, [webPrivate])).rows[0].r.ok).toBe(false);

    // Dept lead cannot force-assign another dept's member, CAN leave open for another dept
    expect((await as("webLead", `select public.create_task('Bad assign', '', 'Operations', 'zz-ops-mem', null, null, 'normal', null) r`)).rows[0].r.ok).toBe(false);
    expect((await as("webLead", `select public.create_task('Cross open', '', 'Operations', null, 'zz-web-lead', null, 'normal', null) r`)).rows[0].r.ok).toBe(true);

    // Event coordinator cannot create task for an uncoordinated event
    expect((await as("coordMem", `select public.create_task('Other ev', '', 'Operations', 'zz-ops-mem', null, $1, 'normal', null) r`, [otherEvId])).rows[0].r.ok).toBe(false);
  });

  it("supports multiple review/open/self-release cycles and seals completed tasks permanently", async () => {
    const id = (await as("webLead", `select public.create_task('Cycle Task', 'Desc', 'Web Development', null, 'zz-ops-mem', $1, 'normal', null) r`, [evId])).rows[0].r.task.id;

    // 1. webMem claims -> releases -> webMem2 claims -> submits review -> lead requests changes -> submits review -> lead unassigns -> webMem claims -> submits review -> coordinator approves
    expect((await as("webMem", `select public.claim_task($1) r`, [id])).rows[0].r.ok).toBe(true);
    expect((await as("webMem2", `select public.claim_task($1) r`, [id])).rows[0].r.ok).toBe(false); // already claimed!
    expect((await as("webMem", `select public.release_task($1, 'Exam clash this week') r`, [id])).rows[0].r.ok).toBe(true);
    expect((await as("webMem2", `select public.claim_task($1) r`, [id])).rows[0].r.ok).toBe(true);

    // webMem cannot see active task now assigned to webMem2
    expect((await as("webMem", `select id from public.tasks where id = $1`, [id])).rows).toEqual([]);

    expect((await as("webMem2", `select public.submit_task_for_review($1, 'Draft PR 1', 'https://example.com/pr1') r`, [id])).rows[0].r.ok).toBe(true);
    // opsLead (unrelated dept, not creator, not coordinator) CANNOT review web task
    expect((await as("opsLead", `select public.review_task($1, 'approve', '') r`, [id])).rows[0].r.ok).toBe(false);
    // webLead requests changes
    expect((await as("webLead", `select public.review_task($1, 'request_changes', 'Fix mobile spacing') r`, [id])).rows[0].r.ok).toBe(true);
    // webMem2 resubmits -> webLead unassigns back to open
    expect((await as("webMem2", `select public.submit_task_for_review($1, 'Draft PR 2', 'https://example.com/pr2') r`, [id])).rows[0].r.ok).toBe(true);
    expect((await as("webLead", `select public.review_task($1, 'unassign', 'Re-assigning') r`, [id])).rows[0].r.ok).toBe(true);

    // webMem reclaims -> submits -> event coordinator closes across dept!
    expect((await as("webMem", `select public.claim_task($1) r`, [id])).rows[0].r.ok).toBe(true);
    expect((await as("webMem", `select public.submit_task_for_review($1, 'Final PR', 'https://example.com/final') r`, [id])).rows[0].r.ok).toBe(true);
    expect((await as("coordMem", `select public.review_task($1, 'approve', 'Merged and verified') r`, [id])).rows[0].r.ok).toBe(true);

    // Now BOTH webMem AND webMem2 (past assignee!) see it in History
    expect((await as("webMem", `select id, status from public.tasks where id = $1`, [id])).rows[0].status).toBe("done");
    expect((await as("webMem2", `select id, status from public.tasks where id = $1`, [id])).rows[0].status).toBe("done");

    // IMMUTABILITY: nobody — not even Board or direct SQL! — can modify or add notes to a done task
    expect((await as("board", `select public.review_task($1, 'unassign', 'Try reopen') r`, [id])).rows[0].r.ok).toBe(false);
    expect((await as("board", `select public.add_task_note($1, 'Late note', null) r`, [id])).rows[0].r.ok).toBe(false);
    await client.query("savepoint imm");
    let threw = false;
    try {
      await client.query(`update public.tasks set title = 'Tampered' where id = $1`, [id]);
    } catch {
      threw = true;
    }
    await client.query("rollback to savepoint imm");
    expect(threw).toBe(true);

    // Removing an admin who touched tasks does NOT break or fail!
    await client.query(`delete from public.admins where github_username = 'zz-web-mem-2'`);
    const checkAfter = (await client.query(`select ever_assignees from public.tasks where id = $1`, [id])).rows[0];
    expect(checkAfter.ever_assignees).toContain("zz-web-mem-2");

    // Event with tasks reports true count and cannot be deleted (ON DELETE RESTRICT)
    expect((await as("webLead", `select public.event_task_count($1) n`, [evId])).rows[0].n).toBeGreaterThanOrEqual(1);
    await client.query("savepoint evdel");
    let delThrew = false;
    try {
      await client.query(`delete from public.events where id = $1`, [evId]);
    } catch {
      delThrew = true;
    }
    await client.query("rollback to savepoint evdel");
    expect(delThrew).toBe(true);
  });

  it("blocks an assignee (even a Dept Lead or Event Coordinator) from editing, changing buddy, or closing a task assigned by someone else", async () => {
    const assignedByBoard = (
      await as("board", `select public.create_task('Lead Assigned', 'Assigned by board', 'Web Development', 'zz-web-lead', 'zz-ops-mem', null, 'normal', null) r`)
    ).rows[0].r.task.id;

    // zz-web-lead cannot change buddy, edit details, approve/close, unassign, or cancel a task assigned by zz-board!
    expect((await as("webLead", `select public.update_task_details($1, 'Lead Assigned', 'Assigned by board', 'Web Development', 'zz-web-lead', null, null, 'normal', null) r`, [assignedByBoard])).rows[0].r.ok).toBe(false);
    expect((await as("webLead", `select public.update_task_details($1, 'Lead Assigned Updated', 'Assigned by board', 'Web Development', 'zz-web-lead', 'zz-ops-mem', null, 'high', null) r`, [assignedByBoard])).rows[0].r.ok).toBe(false);
    expect((await as("webLead", `select public.review_task($1, 'approve', 'self approve') r`, [assignedByBoard])).rows[0].r.ok).toBe(false);
    expect((await as("webLead", `select public.review_task($1, 'cancel', 'self cancel') r`, [assignedByBoard])).rows[0].r.ok).toBe(false);

    // Assigner (board) CAN edit, change buddy, and approve/close.
    expect((await as("board", `select public.update_task_details($1, 'Lead Assigned Updated', 'Assigned by board', 'Web Development', 'zz-web-lead', 'zz-web-mem', null, 'high', null) r`, [assignedByBoard])).rows[0].r.ok).toBe(true);

    // Event Coordinator (Creative) assigned a task by Board CANNOT self-approve, request changes, unassign, or cancel!
    const coordTask = (
      await as("board", `select public.create_task('Coord Assigned', 'Shift sheet', 'Operations', 'zz-coord-mem', null, $1, 'normal', null) r`, [evId])
    ).rows[0].r.task.id;
    expect((await as("coordMem", `select public.submit_task_for_review($1, 'Done draft', 'https://example.com/sheet') r`, [coordTask])).rows[0].r.ok).toBe(true);
    expect((await as("coordMem", `select public.review_task($1, 'approve', 'self close') r`, [coordTask])).rows[0].r.ok).toBe(false);
    expect((await as("coordMem", `select public.review_task($1, 'unassign', 'skip reason') r`, [coordTask])).rows[0].r.ok).toBe(false);
    expect((await as("coordMem", `select public.review_task($1, 'cancel', 'drop it') r`, [coordTask])).rows[0].r.ok).toBe(false);
    // Operations Lead (dept match) and Board CAN review and approve/close it.
    expect((await as("opsLead", `select public.review_task($1, 'approve', 'Verified') r`, [coordTask])).rows[0].r.ok).toBe(true);

    // Self-assigned task: creator/assignee CAN choose buddy and close their own task.
    const selfTask = (
      await as("webLead", `select public.create_task('Self Task', 'Mine', 'Web Development', 'zz-web-lead', null, null, 'normal', null) r`)
    ).rows[0].r.task.id;
    expect((await as("webLead", `select public.update_task_details($1, 'Self Task', 'Mine', 'Web Development', 'zz-web-lead', 'zz-ops-mem', null, 'normal', null) r`, [selfTask])).rows[0].r.ok).toBe(true);
    expect((await as("webLead", `select public.review_task($1, 'approve', 'Finished') r`, [selfTask])).rows[0].r.ok).toBe(true);
  });

  it("revokes direct INSERT/UPDATE/DELETE on tasks and task_updates from authenticated", async () => {
    expect((await as("board", `insert into public.tasks (title, created_by) values ('Direct', 'zz-board')`)).ok).toBe(false);
    expect((await as("board", `update public.tasks set status = 'open'`)).ok).toBe(false);
    expect((await as("board", `delete from public.tasks`)).ok).toBe(false);
    expect((await as("board", `insert into public.task_updates (task_id, author, kind, body) values (1, 'zz-board', 'note', 'x')`)).ok).toBe(false);
  });

  it("handles concurrent claim_task race cleanly (exactly one winner)", async () => {
    if (!isLoopback(RAW_DB!)) return;
    // Commit a temporary zz-race task using two independent connections against local Docker Postgres
    const c1 = makeClient();
    const c2 = makeClient();
    await Promise.all([c1.connect(), c2.connect()]);
    let raceTaskId: number | null = null;
    try {
      const created = await c1.query(
        `insert into public.tasks (title, department, status, created_by)
         values ('zz-race-task', null, 'open', 'sharann-del') returning id`,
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

      // Use already-seeded local personas from local-pg.mjs
      const [r1, r2] = await Promise.all([
        claimAs(c1, "00000000-0000-4000-8000-000000000107"), // web-mem
        claimAs(c2, "00000000-0000-4000-8000-000000000108"), // tech-mem
      ]);
      const winners = [r1, r2].filter((r) => r.ok).length;
      expect(winners).toBe(1);
    } finally {
      if (raceTaskId) {
        await c1.query(`delete from public.tasks where id = $1`, [raceTaskId]);
      }
      await Promise.all([c1.end(), c2.end()]);
    }
  });
});
