// Local-only Docker Postgres + PostgREST replica for testing migrations 0001..0023,
// real Postgres RLS/triggers/RPCs, and running the entire CMS UI locally against
// a clone of the production backup WITHOUT touching staging or production Supabase.
//
// Usage:
//   node scripts/local-pg.mjs up                     # start DB + PostgREST, apply 0001..0023, restore newest backup
//   node scripts/local-pg.mjs up --from-backup x.json
//   node scripts/local-pg.mjs reset
//   node scripts/local-pg.mjs stop                   # remove local DB & PostgREST containers

import { createHash, createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";

const NET_NAME = "fable-local-net";
const PG_CONTAINER = "fable-cms-local-pg";
const REST_CONTAINER = "fable-cms-local-rest";
const PG_PORT = process.env.LOCAL_PG_PORT || "5439";
const REST_PORT = process.env.LOCAL_REST_PORT || "54392";
const DB_NAME = "fable_local";
const DB_URL = `postgres://postgres:postgres@127.0.0.1:${PG_PORT}/${DB_NAME}`;
const MIGRATIONS_DIR = resolve(import.meta.dirname, "../supabase/migrations");
const BACKUPS_DIR = resolve(import.meta.dirname, "../backups");

export const LOCAL_JWT_SECRET = "local-dev-only-jwt-secret-min-32-chars-ok";

export function signLocalJwt(payload) {
  const b64url = (obj) =>
    Buffer.from(JSON.stringify(obj))
      .toString("base64")
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
  const header = b64url({ alg: "HS256", typ: "JWT" });
  const body = b64url(payload);
  const sig = createHmac("sha256", LOCAL_JWT_SECRET)
    .update(`${header}.${body}`)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  return `${header}.${body}.${sig}`;
}

export const LOCAL_ANON_JWT = signLocalJwt({
  role: "anon",
  iss: "supabase-local",
  iat: 1700000000,
  exp: 2200000000,
});

const SUPABASE_STUB_SQL = `
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
    create role authenticator noinherit login password 'localdev';
  end if;
end $$;

grant anon, authenticated, service_role to authenticator;
grant usage on schema extensions to anon, authenticated, service_role;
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

// Extra local test personas (added only if not already present in the restored backup).
// Under the unified model: (admin | owner) + Board = Board, (admin | owner) + dept = Dept Lead, creator/member = Member.
const EXTRA_TEST_PERSONAS = [
  { username: "zz-creator", cmsRole: "creator", displayName: "Test Creator", department: "Creative & Communications" },
  { username: "zz-web-lead", cmsRole: "admin", displayName: "Test Web Lead", department: "Web Development" },
  { username: "zz-ops-lead", cmsRole: "admin", displayName: "Test Ops Lead", department: "Operations" },
  { username: "zz-web-mem", cmsRole: "member", displayName: "Test Web Member", department: "Web Development" },
  { username: "zz-ops-mem", cmsRole: "member", displayName: "Test Ops Member", department: "Operations" },
];

// Deterministic UUID v4-shaped IDs from username (SHA-256) so sessions stay collision-free across resets.
function deterministicUid(username) {
  const h = createHash("sha256").update(username).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function docker(args, opts = {}) {
  return execFileSync("docker", args, { stdio: "pipe", encoding: "utf8", ...opts });
}

function ensureNetwork() {
  try {
    docker(["network", "inspect", NET_NAME]);
  } catch {
    docker(["network", "create", NET_NAME]);
  }
}

function waitForPostgres() {
  for (let i = 0; i < 40; i++) {
    try {
      docker(["exec", PG_CONTAINER, "pg_isready", "-U", "postgres", "-d", DB_NAME]);
      return;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    }
  }
  throw new Error("Local Postgres container did not become ready in time.");
}

function ensurePostgres() {
  ensureNetwork();
  try {
    const running = docker(["inspect", "-f", "{{.State.Running}}", PG_CONTAINER]).trim();
    if (running !== "true") {
      docker(["start", PG_CONTAINER]);
    }
    try {
      docker(["network", "connect", NET_NAME, PG_CONTAINER]);
    } catch {
      // already attached
    }
  } catch {
    docker([
      "run",
      "-d",
      "--name",
      PG_CONTAINER,
      "--network",
      NET_NAME,
      "-e",
      "POSTGRES_PASSWORD=postgres",
      "-e",
      `POSTGRES_DB=${DB_NAME}`,
      "-p",
      `127.0.0.1:${PG_PORT}:5432`,
      "postgres:16-alpine",
    ]);
  }
  waitForPostgres();
}

function restartPostgrest() {
  try {
    docker(["rm", "-f", REST_CONTAINER]);
  } catch {
    // not running
  }
  docker([
    "run",
    "-d",
    "--name",
    REST_CONTAINER,
    "--network",
    NET_NAME,
    "-e",
    `PGRST_DB_URI=postgres://authenticator:localdev@${PG_CONTAINER}:5432/${DB_NAME}`,
    "-e",
    "PGRST_DB_SCHEMAS=public",
    "-e",
    "PGRST_DB_ANON_ROLE=anon",
    "-e",
    `PGRST_JWT_SECRET=${LOCAL_JWT_SECRET}`,
    "-p",
    `127.0.0.1:${REST_PORT}:3000`,
    "postgrest/postgrest:latest",
  ]);
}

function resolveBackupFile(explicitArg) {
  if (explicitArg) {
    const p = resolve(process.cwd(), explicitArg);
    if (!existsSync(p)) throw new Error(`Backup file not found: ${p}`);
    return p;
  }
  if (!existsSync(BACKUPS_DIR)) return null;
  const files = readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith(".json") && !f.startsWith("staging-"))
    .sort();
  if (!files.length) return null;
  return resolve(BACKUPS_DIR, files[files.length - 1]);
}

const RESTORE_ORDER = [
  "admins",
  "aims",
  "club_settings",
  "media",
  "events",
  "members",
  "releases",
  "applications",
  "registrations",
  "event_questions",
  "attendance_checkpoints",
  "attendance_roster",
  "attendance_marks",
  "audit_log",
  "task_profiles",
  "event_coordinators",
  "tasks",
  "task_interests",
  "task_updates",
];

async function applyMigrationsAndClone(backupPath) {
  const client = new pg.Client({ connectionString: DB_URL, ssl: false });
  await client.connect();
  try {
    await client.query("drop schema if exists public cascade; create schema public;");
    await client.query(SUPABASE_STUB_SQL);
    await client.query("truncate auth.users cascade;");

    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => /^\d{4}_.+\.sql$/.test(f))
      .sort();

    for (const file of files) {
      let sql = readFileSync(resolve(MIGRATIONS_DIR, file), "utf8");
      if (file === "0010_application_alert.sql") {
        sql = sql.replace(/^\s*create\s+extension\b.*pg_net.*$/gim, "-- (local stub: pg_net omitted)");
      }
      await client.query(sql);
      console.log(`applied ${file}`);
    }

    if (backupPath) {
      const backup = JSON.parse(readFileSync(backupPath, "utf8"));
      const tables = backup.tables ?? {};
      // Temporarily disable audit & rate-limit triggers while restoring exact snapshot rows
      await client.query("set session_replication_role = 'replica'");
      try {
        for (const table of RESTORE_ORDER) {
          const rows = tables[table];
          if (!Array.isArray(rows) || rows.length === 0) continue;
          const res = await client.query(
            `insert into public."${table}" overriding system value
             select * from json_populate_recordset(null::public."${table}", $1::json)
             on conflict do nothing`,
            [JSON.stringify(rows)],
          );
          console.log(`restored ${table.padEnd(24)} ${res.rowCount}/${rows.length} rows`);
        }
      } finally {
        await client.query("set session_replication_role = 'origin'");
      }

      // Reset all identity sequences so new inserts don't collide with restored IDs
      const seqs = await client.query(
        `select t.relname as tbl, a.attname as col
         from pg_class t
         join pg_namespace n on n.oid = t.relnamespace
         join pg_attribute a on a.attrelid = t.oid
         where n.nspname = 'public' and t.relkind = 'r' and a.attidentity <> ''`,
      );
      for (const { tbl, col } of seqs.rows) {
        await client.query(
          `select setval(pg_get_serial_sequence($1, $2), coalesce((select max(${col}) from public.${tbl}), 1), true)`,
          [`public.${tbl}`, col],
        );
      }

      // Re-run the 0023_tasks.sql backfill after restoring production `admins` so real names/depts match prod migration order
      const sql0023 = readFileSync(resolve(MIGRATIONS_DIR, "0023_tasks.sql"), "utf8");
      const m = sql0023.match(/-- BACKFILL_START([\s\S]*?)-- BACKFILL_END/);
      if (m) {
        await client.query(m[1]);
      } else {
        await client.query(
          `insert into public.task_profiles (github_username, cms_role, updated_by)
           select a.github_username, a.role, 'local-clone'
           from public.admins a
           on conflict (github_username) do nothing`,
        );
      }
      console.log(`cloned backup: ${backupPath}`);
    }

    // Create auth.users + auth.identities for every admin in public.admins (restored + test)
    for (const p of EXTRA_TEST_PERSONAS) {
      await client.query(
        `insert into public.admins (github_username, role, added_by)
         values ($1, $2, 'local-seed')
         on conflict (github_username) do update set role = excluded.role`,
        [p.username, p.cmsRole],
      );
      await client.query(
        `update public.task_profiles
         set display_name = case when display_name = '' then $2 else display_name end,
             department = $3
         where github_username = $1 and updated_by in ('system', 'migration-0023', 'local-clone', 'local-seed')`,
        [p.username, p.displayName, p.department],
      );
    }

    const { rows: allAdmins } = await client.query(`select github_username from public.admins order by github_username`);
    for (const { github_username } of allAdmins) {
      const uid = deterministicUid(github_username);
      await client.query(
        `insert into auth.users (id, instance_id, aud, role, email)
         values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2)
         on conflict (id) do nothing`,
        [uid, `${github_username}@local.test`],
      );
      await client.query(
        `delete from auth.identities where user_id = $1`,
        [uid],
      );
      await client.query(
        `insert into auth.identities (user_id, provider, provider_id, identity_data)
         values ($1, 'github', $2, $3::jsonb)`,
        [uid, github_username, JSON.stringify({ user_name: github_username, sub: github_username })],
      );
    }

    console.log(`\nLocal Docker Postgres: ${DB_URL}`);
    console.log(`Local PostgREST:       http://127.0.0.1:${REST_PORT}`);
    console.log(`Seeded auth identities for ${allAdmins.length} CMS accounts.`);
  } finally {
    await client.end();
  }
}

const isCli = import.meta.url === `file://${process.argv[1]}`;
if (isCli) {
  const cmd = process.argv[2] ?? "up";
  if (cmd === "stop") {
    for (const name of [REST_CONTAINER, PG_CONTAINER]) {
      try {
        docker(["rm", "-f", name]);
        console.log(`Removed ${name}.`);
      } catch {
        console.log(`${name} not running.`);
      }
    }
  } else if (cmd === "up" || cmd === "reset") {
    const idx = process.argv.indexOf("--from-backup");
    const explicit = idx > -1 ? process.argv[idx + 1] : undefined;
    const backupPath = resolveBackupFile(explicit);
    ensurePostgres();
    await applyMigrationsAndClone(backupPath);
    restartPostgrest();
  } else {
    console.error("Usage: node scripts/local-pg.mjs [up|reset|stop] [--from-backup path]");
    process.exit(1);
  }
}
