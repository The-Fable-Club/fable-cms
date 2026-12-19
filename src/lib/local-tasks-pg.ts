import "server-only";
import { cookies } from "next/headers";
import type { Pool as PgPool, PoolClient } from "pg";
import { DEFAULT_LOCAL_PERSONA, LOCAL_PERSONA_COOKIE, isLocalTasksDev } from "@/lib/local-dev";
import { roleFromRank, type Role } from "@/lib/roles";

export type LocalPersonaOption = {
  username: string;
  displayName: string;
  cmsRole: Role;
  taskRole: string;
  department: string | null;
};

let pool: PgPool | null = null;

async function getPool(): Promise<PgPool> {
  if (!isLocalTasksDev()) {
    throw new Error("Local Docker Postgres mode is disabled.");
  }
  if (!pool) {
    const { Pool } = await import("pg");
    pool = new Pool({
      connectionString: process.env.LOCAL_TASKS_DATABASE_URL!.trim(),
      ssl: false,
      max: 6,
    });
  }
  return pool;
}

async function resolvePersonaSub(client: PoolClient, requestedUsername: string): Promise<{ uid: string; username: string; cmsRole: Role } | null> {
  const clean = requestedUsername.trim().toLowerCase();
  const res = await client.query(
    `select i.user_id::text as uid,
            lower(i.identity_data ->> 'user_name') as username,
            a.role
     from auth.identities i
     join public.admins a on a.github_username = lower(i.identity_data ->> 'user_name')
     where i.provider = 'github'
       and lower(i.identity_data ->> 'user_name') = $1
     limit 1`,
    [clean],
  );
  const row = res.rows[0] as { uid: string; username: string; role: string } | undefined;
  if (!row) return null;
  const rankMap: Record<string, number> = { member: 1, creator: 2, admin: 3, owner: 4 };
  const role = roleFromRank(rankMap[row.role] ?? 0);
  if (!role) return null;
  return { uid: row.uid, username: row.username, cmsRole: role };
}

/** Current local dev persona (cookie-selected, defaulting to sharann-del). Only active in LOCAL_TASKS_PG=1 dev mode. */
export async function getLocalDevAdmin(): Promise<{ username: string; role: Role; avatar: null; uid: string } | null> {
  if (!isLocalTasksDev()) return null;
  const store = await cookies();
  const picked = store.get(LOCAL_PERSONA_COOKIE)?.value ?? DEFAULT_LOCAL_PERSONA;
  const p = await getPool();
  const client = await p.connect();
  try {
    const found =
      (await resolvePersonaSub(client, picked)) ??
      (await resolvePersonaSub(client, DEFAULT_LOCAL_PERSONA));
    if (!found) return null;
    return { username: found.username, role: found.cmsRole, avatar: null, uid: found.uid };
  } finally {
    client.release();
  }
}

/** Run queries as the active local dev persona with REAL Postgres role + RLS enforced! */
export async function withLocalPersona<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const me = await getLocalDevAdmin();
  if (!me) throw new Error("No local dev persona found. Run: node scripts/local-pg.mjs up");
  const p = await getPool();
  const client = await p.connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await client.query(
      "select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: me.uid, role: "authenticated" }), me.uid],
    );
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}

/** List seeded personas for the local Dev Persona Switcher bar. */
export async function listLocalPersonas(): Promise<LocalPersonaOption[]> {
  if (!isLocalTasksDev()) return [];
  const p = await getPool();
  const res = await p.query(
    `select a.github_username as username,
            coalesce(nullif(tp.display_name, ''), '@' || a.github_username) as "displayName",
            a.role as "cmsRole",
            coalesce(tp.task_role, 'member') as "taskRole",
            tp.department
     from public.admins a
     left join public.task_profiles tp on tp.github_username = a.github_username
     order by
       case coalesce(tp.task_role, 'member') when 'board' then 1 when 'lead' then 2 else 3 end,
       a.github_username`,
  );
  return res.rows as LocalPersonaOption[];
}
