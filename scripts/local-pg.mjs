// Local-only Docker Postgres harness for testing migrations 0001..0023, RLS, triggers, RPCs,
// and running the Task Manager UI locally WITHOUT touching staging or production Supabase.
//
// Usage:
//   node scripts/local-pg.mjs up      # start container (if needed), reset DB, apply 0001..0023, seed local demo data
//   node scripts/local-pg.mjs reset   # wipe public schema & re-apply 0001..0023 + seed
//   node scripts/local-pg.mjs stop    # stop and remove the local container
//
// Connection string: postgres://postgres:postgres@127.0.0.1:5439/fable_local

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";

const CONTAINER = "fable-cms-local-pg";
const PORT = process.env.LOCAL_PG_PORT || "5439";
const DB_NAME = "fable_local";
const DB_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/${DB_NAME}`;
const MIGRATIONS_DIR = resolve(import.meta.dirname, "../supabase/migrations");

const SUPABASE_STUB_SQL = `
create extension if not exists pgcrypto;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated;
alter default privileges in schema public grant usage, select on sequences to anon, authenticated, service_role;

create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;

create table if not exists auth.users (
  id uuid primary key,
  instance_id uuid,
  aud text,
  role text,
  email text
);

create table if not exists auth.identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  provider_id text not null,
  identity_data jsonb not null default '{}'::jsonb,
  last_sign_in_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

create or replace function auth.uid() returns uuid
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), '')::uuid,
    nullif(auth.jwt() ->> 'sub', '')::uuid
  )
$$;

create or replace function auth.role() returns text
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(auth.jwt() ->> 'role', '')
  )
$$;

create schema if not exists storage;
grant usage on schema storage to anon, authenticated, service_role;
create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text
);
alter table storage.objects enable row level security;

create schema if not exists vault;
create table if not exists vault.decrypted_secrets (
  name text primary key,
  decrypted_secret text
);
revoke all on schema vault from public, anon, authenticated;

create schema if not exists net;
create or replace function net.http_post(
  url text,
  body jsonb default '{}'::jsonb,
  params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb,
  timeout_milliseconds int default 5000
) returns bigint
language sql as $$ select 0::bigint $$;
`;

export const LOCAL_PERSONAS = [
  { uid: "00000000-0000-4000-8000-000000000101", username: "haise-727", cmsRole: "owner", displayName: "Haise", taskRole: "board", department: null },
  { uid: "00000000-0000-4000-8000-000000000102", username: "sharann-del", cmsRole: "owner", displayName: "Sharann M", taskRole: "board", department: null },
  { uid: "00000000-0000-4000-8000-000000000103", username: "dhritivaz", cmsRole: "owner", displayName: "Dhriti Vaz", taskRole: "board", department: null },
  { uid: "00000000-0000-4000-8000-000000000104", username: "web-lead", cmsRole: "admin", displayName: "Skandan (Web Lead)", taskRole: "lead", department: "Web Development" },
  { uid: "00000000-0000-4000-8000-000000000105", username: "ops-lead", cmsRole: "admin", displayName: "Rakshith (Ops Lead)", taskRole: "lead", department: "Operations" },
  { uid: "00000000-0000-4000-8000-000000000106", username: "tech-lead", cmsRole: "creator", displayName: "Sanjani (Cloud Lead)", taskRole: "lead", department: "Cloud DevOps & Security" },
  { uid: "00000000-0000-4000-8000-000000000107", username: "web-mem", cmsRole: "member", displayName: "Aarav (Web)", taskRole: "member", department: "Web Development" },
  { uid: "00000000-0000-4000-8000-000000000108", username: "tech-mem", cmsRole: "member", displayName: "Meera (Cloud)", taskRole: "member", department: "Cloud DevOps & Security" },
  { uid: "00000000-0000-4000-8000-000000000109", username: "ops-mem", cmsRole: "member", displayName: "Rohan (Ops & Coord)", taskRole: "member", department: "Operations" },
  { uid: "00000000-0000-4000-8000-000000000110", username: "design-mem", cmsRole: "member", displayName: "Ananya (Creative)", taskRole: "member", department: "Creative & Communications" },
];

function docker(args, opts = {}) {
  return execFileSync("docker", args, { stdio: "pipe", encoding: "utf8", ...opts });
}

function waitForPostgres() {
  for (let i = 0; i < 40; i++) {
    try {
      docker(["exec", CONTAINER, "pg_isready", "-U", "postgres", "-d", DB_NAME]);
      return;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    }
  }
  throw new Error("Local Postgres container did not become ready in time.");
}

function ensureContainer() {
  try {
    const running = docker(["inspect", "-f", "{{.State.Running}}", CONTAINER]).trim();
    if (running !== "true") {
      docker(["start", CONTAINER]);
    }
  } catch {
    docker([
      "run",
      "-d",
      "--name",
      CONTAINER,
      "-e",
      "POSTGRES_PASSWORD=postgres",
      "-e",
      `POSTGRES_DB=${DB_NAME}`,
      "-p",
      `127.0.0.1:${PORT}:5432`,
      "postgres:16-alpine",
    ]);
  }
  waitForPostgres();
}

async function applyMigrationsAndSeed() {
  const client = new pg.Client({ connectionString: DB_URL, ssl: false });
  await client.connect();
  try {
    // Clean reset so repeated runs are deterministic.
    await client.query("drop schema if exists public cascade; create schema public;");
    await client.query(SUPABASE_STUB_SQL);

    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => /^\d{4}_.+\.sql$/.test(f))
      .sort();

    for (const file of files) {
      let sql = readFileSync(resolve(MIGRATIONS_DIR, file), "utf8");
      // Plain postgres:16-alpine doesn't ship Supabase's pg_net extension; stub net.http_post handles it locally.
      if (file === "0010_application_alert.sql") {
        sql = sql.replace(/^\s*create\s+extension\b.*pg_net.*$/gim, "-- (local stub: pg_net omitted)");
      }
      try {
        await client.query(sql);
      } catch (e) {
        console.error(`Failed applying migration ${file}:`, e.message);
        throw e;
      }
      console.log(`applied ${file}`);
    }

    // Seed local personas (auth.users + auth.identities + admins + task_profiles)
    for (const p of LOCAL_PERSONAS) {
      await client.query(
        `insert into auth.users (id, instance_id, aud, role, email)
         values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2)
         on conflict (id) do nothing`,
        [p.uid, `${p.username}@local.test`],
      );
      await client.query(
        `insert into auth.identities (user_id, provider, provider_id, identity_data)
         values ($1, 'github', $2, $3::jsonb)`,
        [p.uid, p.username, JSON.stringify({ user_name: p.username, sub: p.username })],
      );
      await client.query(
        `insert into public.admins (github_username, role, added_by)
         values ($1, $2, 'local-seed')
         on conflict (github_username) do update set role = excluded.role`,
        [p.username, p.cmsRole],
      );
      await client.query(
        `insert into public.task_profiles (github_username, display_name, task_role, department, updated_by)
         values ($1, $2, $3, $4, 'local-seed')
         on conflict (github_username) do update
         set display_name = excluded.display_name, task_role = excluded.task_role, department = excluded.department`,
        [p.username, p.displayName, p.taskRole, p.department],
      );
    }

    // Seed sample events
    const ev1 = (
      await client.query(
        `insert into public.events (slug, title, kind, date_mode, start_date, time_mode, time_text, venue_mode, venue, seats_mode, apply_mode, summary, draft)
         values ('local-blind-build', 'Blind Build 2026', 'Hackathon', 'exact', '2026-12-28', 'text', '9:00 AM', 'text', 'Auditorium', 'open', 'none', 'Local sample hackathon for testing task coordination.', false)
         returning id`,
      )
    ).rows[0].id;
    const ev2 = (
      await client.query(
        `insert into public.events (slug, title, kind, date_mode, start_date, time_mode, time_text, venue_mode, venue, seats_mode, apply_mode, summary, draft)
         values ('local-ai-workshop', 'Agentic AI Workshop', 'Workshop', 'exact', '2027-01-12', 'tba', '', 'tba', '', 'open', 'none', 'Local sample workshop draft.', true)
         returning id`,
      )
    ).rows[0].id;

    // Assign Rohan (ops-mem) as Event Coordinator for Blind Build 2026 (demonstrates member + event coordinator!)
    await client.query(
      `insert into public.event_coordinators (event_id, github_username, assigned_by)
       values ($1, 'ops-mem', 'sharann-del')`,
      [ev1],
    );

    // Seed sample tasks covering every state & visibility case
    const asUser = async (uid, sql, params = []) => {
      await client.query("begin");
      try {
        await client.query("set local role authenticated");
        await client.query(
          "select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
          [JSON.stringify({ sub: uid, role: "authenticated" }), uid],
        );
        const r = await client.query(sql, params);
        await client.query("commit");
        return r.rows[0];
      } catch (e) {
        await client.query("rollback");
        throw e;
      }
    };

    const byName = Object.fromEntries(LOCAL_PERSONAS.map((p) => [p.username, p.uid]));

    // 1. Club-wide open task (everyone can see & claim)
    await asUser(byName["dhritivaz"], `select public.create_task($1,$2,$3,$4,$5,$6,$7,$8)`, [
      "Book main auditorium microphones",
      "Confirm 2 wireless mics + backup batteries with estate office.",
      null,
      null,
      "ops-lead",
      ev1,
      "high",
      "2026-12-23",
    ]);

    // 2. Web Dev dept open task (only Web Dev + leads/board + event coord can see & claim)
    await asUser(byName["web-lead"], `select public.create_task($1,$2,$3,$4,$5,$6,$7,$8)`, [
      "Add countdown timer to registration page",
      "Match existing serif/mono styling; no new packages.",
      "Web Development",
      null,
      "tech-mem",
      ev1,
      "normal",
      "2026-12-24",
    ]);

    // 3. Assigned cross-dept task with buddy (assigned to web-mem, buddy tech-mem)
    await asUser(byName["sharann-del"], `select public.create_task($1,$2,$3,$4,$5,$6,$7,$8)`, [
      "Wire Blind Build dataset download links",
      "Upload zip links and verify checksums before opening draw.",
      "Web Development",
      "web-mem",
      "tech-mem",
      ev1,
      "urgent",
      "2026-12-19",
    ]);

    // 4. In-review task ready for PR-style review
    const revRow = await asUser(byName["ops-lead"], `select public.create_task($1,$2,$3,$4,$5,$6,$7,$8)`, [
      "Draft volunteer shift sheet",
      "Split check-in, stage, and helpdesk slots across 6 hours.",
      "Operations",
      "ops-mem",
      "dhritivaz",
      ev1,
      "normal",
      "2026-12-26",
    ]);
    await asUser(byName["ops-mem"], `select public.submit_task_for_review($1,$2,$3)`, [
      revRow.create_task.task.id,
      "Created shift matrix for all 12 volunteers covering 8:00 AM - 4:00 PM.",
      "https://example.com/shift-sheet",
    ]);

    // 5. Completed (immutable) task where web-mem was previously assigned, released, then completed by web-lead
    const doneRow = await asUser(byName["sharann-del"], `select public.create_task($1,$2,$3,$4,$5,$6,$7,$8)`, [
      "Publish Blind Build teaser poster",
      "Post teaser on Instagram and WhatsApp groups.",
      "Creative & Communications",
      "web-mem",
      "design-mem",
      ev1,
      "high",
      "2026-12-18",
    ]);
    const doneId = doneRow.create_task.task.id;
    await asUser(byName["web-mem"], `select public.release_task($1,$2)`, [doneId, "Switched to exam prep, releasing for design team."]);
    await asUser(byName["design-mem"], `select public.claim_task($1)`, [doneId]);
    await asUser(byName["design-mem"], `select public.submit_task_for_review($1,$2,$3)`, [
      doneId,
      "Published teaser across IG story + feed.",
      "https://example.com/teaser",
    ]);
    await asUser(byName["sharann-del"], `select public.review_task($1,$2,$3)`, [doneId, "approve", "Looks great, closing."]);

    // 6. Cross-dept request opened by Cloud Lead targeting Creative (open, unclaimed)
    await asUser(byName["tech-lead"], `select public.create_task($1,$2,$3,$4,$5,$6,$7,$8)`, [
      "Create architecture diagram for workshop deck",
      "Clean light-mode SVG showing agent tool-calling loop.",
      "Creative & Communications",
      null,
      "tech-lead",
      ev2,
      "normal",
      "2027-01-05",
    ]);

    console.log(`\nLocal Docker Postgres ready: ${DB_URL}`);
    console.log(`Seeded ${LOCAL_PERSONAS.length} personas, 2 events (Blind Build id=${ev1}, AI Workshop id=${ev2}), and 6 sample tasks.`);
  } finally {
    await client.end();
  }
}

const cmd = process.argv[2] ?? "up";
if (cmd === "stop") {
  try {
    docker(["rm", "-f", CONTAINER]);
    console.log(`Removed container ${CONTAINER}.`);
  } catch {
    console.log(`Container ${CONTAINER} was not running.`);
  }
} else if (cmd === "up" || cmd === "reset") {
  ensureContainer();
  await applyMigrationsAndSeed();
} else {
  console.error("Usage: node scripts/local-pg.mjs [up|reset|stop]");
  process.exit(1);
}
