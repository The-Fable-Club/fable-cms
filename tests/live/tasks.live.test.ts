// LIVE (local Docker Postgres OR staging): proves migration 0023 enforces all Task Manager
// rules, club_member PII isolation, creator new-event coordinator rule, dept triage (Show Interest),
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

  const seedUsers: [string, string, "club_member" | "member" | "creator" | "admin" | "owner", "member" | "lead" | "board", string | null][] = [
    [U.board, "zz-t-board", "club_member", "board", null], // CMS club_member + club board proves strict separation!
    [U.webLead, "zz-t-web-lead", "creator", "lead", "Web Development"],
    [U.opsLead, "zz-t-ops-lead", "creator", "lead", "Operations"],
    [U.webMem, "zz-t-web-mem", "club_member", "member", "Web Development"],
    [U.webMem2, "zz-t-web-mem-2", "club_member", "member", "Web Development"],
    [U.opsMem, "zz-t-ops-mem", "club_member", "member", "Operations"],
    [U.coordMem, "zz-t-coord-mem", "club_member", "member", "Creative & Communications"],
    [U.cmsAdminMember, "zz-t-cms-admin", "admin", "member", "Finance"],
    [U.cmsCreator, "zz-t-cms-creator", "creator", "member", "Finance"],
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

  await client.query(`insert into public.event_coordinators (event_id, github_username, assigned_by) values ($1, 'zz-t-coord-mem', 'live-test')`, [evId]);
});

afterAll(async () => {
  if (!HAS_DB || !client) return;
  await client.query("rollback");
  await client.end();
});

describe.skipIf(!HAS_DB)("task manager database rules (0023)", () => {
  it("keeps club_member out of sign-up PII, events, members, and admins while allowing tasks", async () => {
    // webMem has cmsRole = 'club_member': role_rank() = 0, cms_rank() = 1
    expect((await as("webMem", `select public.role_rank() r, public.cms_rank() c`)).rows[0]).toEqual({ r: 0, c: 1 });
    expect((await as("webMem", `select 1 from public.applications`)).count).toBe(0);
    expect((await as("webMem", `select 1 from public.registrations`)).count).toBe(0);
    expect((await as("webMem", `select 1 from public.event_questions`)).count).toBe(0);
    expect((await as("webMem", `select 1 from public.events`)).count).toBe(0);
    expect((await as("webMem", `select 1 from public.members`)).count).toBe(0);
    expect((await as("webMem", `select 1 from public.admins`)).count).toBe(0);
    // CMS admin can add a club_member via 0021 policy
    expect((await as("cmsAdminMember", `insert into public.admins (github_username, role, added_by) values ('zz-new-club-mem', 'club_member', 'zz-t-cms-admin')`)).ok).toBe(true);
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

    // Web Dev member CANNOT claim yet, CAN show interest
    expect((await as("webMem", `select public.claim_task($1) r`, [tid])).rows[0].r.ok).toBe(false);
    expect((await as("opsMem", `select public.toggle_task_interest($1) r`, [tid])).rows[0].r.ok).toBe(false); // wrong dept
    expect((await as("webMem", `select public.toggle_task_interest($1) r`, [tid])).rows[0].r.interested).toBe(true);
    expect((await as("webMem2", `select public.toggle_task_interest($1) r`, [tid])).rows[0].r.interested).toBe(true);

    // Web Dev Lead sees both interested members; plain member only sees self
    expect((await as("webLead", `select github_username from public.task_interests where task_id = $1`, [tid])).count).toBe(2);
    expect((await as("webMem", `select github_username from public.task_interests where task_id = $1`, [tid])).count).toBe(1);

    // Ops Lead CANNOT open Web Dev's task for claiming; Web Dev Lead CAN!
    expect((await as("opsLead", `select public.open_task_for_claiming($1) r`, [tid])).rows[0].r.ok).toBe(false);
    expect((await as("webLead", `select public.open_task_for_claiming($1) r`, [tid])).rows[0].r.ok).toBe(true);

    // Now webMem claims it -> then self-releases -> resets is_claimable = false for dept triage!
    expect((await as("webMem", `select public.claim_task($1) r`, [tid])).rows[0].r.ok).toBe(true);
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
    const evTask = Number((await as("board", `select public.create_task('Ev Shift Sheet', '', 'Operations', 'zz-t-coord-mem', null, $1, 'normal', null, null) r`, [evId])).rows[0].r.task.id);
    expect((await as("coordMem", `select public.submit_task_for_review($1, 'Sheet ready', 'https://example.com/s') r`, [evTask])).rows[0].r.ok).toBe(true);
    expect((await as("coordMem", `select public.review_task($1, 'approve', 'Done') r`, [evTask])).rows[0].r.ok).toBe(true);

    // Cancelled reopen rule (L60): creator, closer, board, target dept lead, or coordinator can reopen
    const cancelTask = Number((await as("board", `select public.create_task('Cancel Test', '', 'Web Development', 'zz-t-web-mem', null, null, 'normal', null, null) r`)).rows[0].r.task.id);
    expect((await as("webLead", `select public.review_task($1, 'cancel', 'Paused') r`, [cancelTask])).rows[0].r.ok).toBe(true);
    // Unrelated opsLead CANNOT reopen Web Dev task; webLead (closer + dept lead) CAN!
    expect((await as("opsLead", `select public.review_task($1, 'reopen', '') r`, [cancelTask])).rows[0].r.ok).toBe(false);
    expect((await as("webLead", `select public.review_task($1, 'reopen', 'Back on') r`, [cancelTask])).rows[0].r.ok).toBe(true);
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
});
