// LIVE: proves the database writes an audit trail for every change, names the real actor, and keeps
// the log append-only (migration 0022). Needs DATABASE_URL in .env.local, otherwise skipped.
// Everything happens inside ONE transaction that is rolled back at the end.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { loadEnv } from "../../scripts/env-file.mjs";

loadEnv();
const HAS_DB = Boolean(process.env.DATABASE_URL);
const ADMIN = "00000000-0000-4000-8000-0000000000b3";
let client: pg.Client;
let appId: number;

async function as(who: "admin" | "anon", sql: string, params: unknown[] = []) {
  await client.query("savepoint s");
  try {
    if (who === "anon") {
      await client.query("set local role anon");
      await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "anon" })]);
    } else {
      await client.query("set local role authenticated");
      await client.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [JSON.stringify({ sub: ADMIN, role: "authenticated" }), ADMIN]);
    }
    const r = await client.query(sql, params);
    await client.query("reset role");
    await client.query("release savepoint s");
    await signOut();
    return { ok: true as const, rows: r.rows, count: r.rowCount ?? 0 };
  } catch (e) {
    await client.query("rollback to savepoint s");
    await client.query("reset role");
    await signOut();
    return { ok: false as const, error: (e as Error).message, rows: [], count: 0 };
  }
}

/** The claims above are transaction-wide, so clear them or the next direct query looks signed in. */
const signOut = () => client.query("select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true)");

const lastEntry = async (entity: string, id: number | string) =>
  (await client.query("select actor, action, detail from audit_log where entity = $1 and entity_id = $2 order by id desc limit 1", [entity, String(id)])).rows[0];

beforeAll(async () => {
  if (!HAS_DB) return;
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.delete("sslmode");
  client = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
  await client.connect();
  await client.query("begin");
  await client.query(`insert into auth.users (id, instance_id, aud, role, email) values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz-audit@example.com')`, [ADMIN]);
  await client.query(
    `insert into auth.identities (id, user_id, provider, provider_id, identity_data, last_sign_in_at, created_at, updated_at)
     values (gen_random_uuid(), $1, 'github', 'zz-audit', $2, now(), now(), now())`,
    [ADMIN, JSON.stringify({ user_name: "Zz-Audit", sub: "zz-audit" })],
  );
  await client.query("insert into admins (github_username, role, added_by) values ('zz-audit', 'admin', 'live-test')");
  appId = (
    await client.query(
      `insert into applications (name, reg_no, email, department, year, phone, team, team_2, tools, team_2_tools, team_2_answer, other_club, build, why, task, intake)
       values ('Zz Audit', '25ZZZ0902', 'zz-audit@example.com', 'Testing', '2nd', '9000000000', 'Cloud DevOps & Security', 'Web Development', 'Linux', 'Git',
               '{"q":"Built a site?","a":"Yes, built a small static site for testing."}'::jsonb, false, 'Something to build', 'Testing the audit trail thoroughly.', 'A test answer to the short task, long enough.', 'zz-test')
       returning id`,
    )
  ).rows[0].id;
});

afterAll(async () => {
  if (!HAS_DB || !client) return;
  await client.query("rollback");
  await client.end();
});

describe.skipIf(!HAS_DB)("audit trail (0022)", () => {
  it("every table except the log itself has the audit trigger", async () => {
    const missing = (
      await client.query(`select tablename from pg_tables t where schemaname = 'public' and tablename <> 'audit_log'
                          and not exists (select 1 from pg_trigger g where g.tgrelid = format('public.%I', t.tablename)::regclass and g.tgname = 't_audit')`)
    ).rows.map((r) => r.tablename);
    expect(missing).toEqual([]);
  });

  it("a status change by an admin is logged with their GitHub name and only what changed", async () => {
    expect((await as("admin", "update applications set status = 'reviewed', notes = 'looked at it' where id = $1", [appId])).count).toBe(1);
    const e = await lastEntry("applications", appId);
    expect(e.actor).toBe("zz-audit");
    expect(e.action).toBe("update");
    expect(e.detail).toEqual({ status: { from: "new", to: "reviewed" }, notes: { from: null, to: "looked at it" } });
  });

  it("saving without changing anything writes no entry", async () => {
    const before = (await client.query("select count(*)::int n from audit_log")).rows[0].n;
    await as("admin", "update applications set status = status where id = $1", [appId]);
    expect((await client.query("select count(*)::int n from audit_log")).rows[0].n).toBe(before);
  });

  it("a direct database session is named as such", async () => {
    await client.query("update applications set notes = 'from a script' where id = $1", [appId]);
    expect((await lastEntry("applications", appId)).actor).toMatch(/^database \(/);
  });

  it("a public form submission is logged as 'public', by id only", async () => {
    const r = await as(
      "anon",
      `insert into applications (name, reg_no, email, department, year, phone, team, team_2, tools, team_2_tools, team_2_answer, other_club, build, why, task, intake)
       values ('Zz Public', '25ZZZ0903', 'zz-public@example.com', 'Testing', '1st', '9000000001', 'Operations', 'Finance', 'Sheets', 'Excel',
               '{"q":"Pitch?","a":"A test pitch that is long enough to pass."}'::jsonb, false, 'Something to build', 'Testing the public path of the audit.', 'A test answer to the short task, long enough.', 'zz-test')`,
    );
    // the public role cannot read the row back (no RETURNING), so find it by the log
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    const e = (await client.query("select actor, action, detail from audit_log where entity = 'applications' and actor = 'public' order by id desc limit 1")).rows[0];
    expect(e).toEqual({ actor: "public", action: "insert", detail: null });
  });

  it("an entry the app writes itself cannot claim to be someone else", async () => {
    expect((await as("admin", "insert into audit_log (actor, entity, entity_id, action) values ('haise-727', 'zz', '1', 'forged')")).ok).toBe(true);
    expect((await client.query("select actor from audit_log where action = 'forged' order by id desc limit 1")).rows[0].actor).toBe("zz-audit");
  });

  it("nobody signed in can change or delete the log", async () => {
    expect((await as("admin", "update audit_log set actor = 'someone' where action = 'forged'")).ok).toBe(false);
    expect((await as("admin", "delete from audit_log where action = 'forged'")).ok).toBe(false);
    expect((await as("anon", "select 1 from audit_log limit 1")).ok).toBe(false);
  });

  it("a deleted row is kept in the log", async () => {
    expect((await as("admin", "delete from applications where id = $1", [appId])).count).toBe(1);
    const e = await lastEntry("applications", appId);
    expect(e.action).toBe("delete");
    expect(e.detail.reg_no).toBe("25ZZZ0902");
  });

  it("long values are clipped", async () => {
    const big = "x".repeat(1000);
    const r = (await client.query("select public.audit_clip(to_jsonb($1::text)) v, public.audit_clip($2::jsonb) o", [big, JSON.stringify({ a: big })])).rows[0];
    expect((r.v as string).length).toBe(301);
    expect(r.o).toMatch(/^\[\d+ characters\]$/);
  });
});
