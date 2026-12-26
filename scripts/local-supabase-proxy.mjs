// Local-only Supabase Auth + PostgREST reverse proxy (127.0.0.1:54391).
//Lets the real Next.js CMS app run locally using standard @supabase/ssr cookies
// and real PostgREST + Postgres RLS with ZERO cloud Supabase contact.
//
// Run alongside `node scripts/local-pg.mjs up`:
//   node scripts/local-supabase-proxy.mjs

import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import pg from "pg";
import { LOCAL_JWT_SECRET, signLocalJwt } from "./local-pg.mjs";

const PORT = Number(process.env.LOCAL_PROXY_PORT || 54391);
const REST_PORT = Number(process.env.LOCAL_REST_PORT || 54392);
const PG_PORT = Number(process.env.LOCAL_PG_PORT || 5439);
const DB_URL = `postgres://postgres:postgres@127.0.0.1:${PG_PORT}/fable_local`;

const pool = new pg.Pool({ connectionString: DB_URL, ssl: false, max: 4 });

function verifyJwt(token) {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = createHmac("sha256", LOCAL_JWT_SECRET)
    .update(`${header}.${body}`)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    if (typeof payload.exp === "number" && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function findLocalUserByEmailOrSub(needle) {
  const clean = String(needle ?? "").trim().toLowerCase();
  const isUuid = /^[0-9a-f-]{36}$/.test(clean);
  const r = await pool.query(
    `select u.id::text, u.email, i.provider, i.provider_id, i.identity_data
     from auth.users u
     join auth.identities i on i.user_id = u.id and i.provider = 'github'
     where ${isUuid ? "u.id::text = $1" : "lower(u.email) = $1 or lower(i.identity_data ->> 'user_name') = $1"}
     limit 1`,
    [clean],
  );
  const row = r.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    aud: "authenticated",
    role: "authenticated",
    email: row.email,
    user_metadata: { user_name: row.identity_data.user_name },
    app_metadata: { provider: "github", providers: ["github"] },
    identities: [
      {
        id: row.id,
        user_id: row.id,
        provider: "github",
        identity_data: row.identity_data,
      },
    ],
  };
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);

  try {
    // 1. Local persona listing for the dev switcher UI
    if (req.method === "GET" && url.pathname === "/local/personas") {
      const r = await pool.query(
        `select a.github_username as username,
                coalesce(nullif(tp.display_name, ''), '@' || a.github_username) as "displayName",
                a.role as "cmsRole",
                public.task_role_for(a.role, tp.department) as "taskRole",
                tp.department
         from public.admins a
         left join public.task_profiles tp on tp.github_username = a.github_username
         order by case a.role when 'owner' then 1 when 'admin' then 2 when 'creator' then 3 when 'member' then 4 else 5 end,
                  coalesce(nullif(tp.display_name, ''), a.github_username)`,
      );
      return sendJson(res, 200, r.rows);
    }

    // 2. Local GoTrue token endpoint (password or refresh_token)
    if (req.method === "POST" && url.pathname === "/auth/v1/token") {
      const grant = url.searchParams.get("grant_type");
      const raw = (await readBody(req)).toString("utf8");
      const body = raw ? JSON.parse(raw) : {};
      const lookup =
        grant === "refresh_token"
          ? String(body.refresh_token ?? "").replace(/^local:/, "")
          : String(body.email ?? "").replace(/@local\.test$/, "");
      const user = await findLocalUserByEmailOrSub(lookup);
      if (!user) return sendJson(res, 400, { error: "invalid_grant", error_description: "Unknown local test user" });

      const now = Math.floor(Date.now() / 1000);
      const access_token = signLocalJwt({
        sub: user.id,
        aud: "authenticated",
        role: "authenticated",
        email: user.email,
        iat: now,
        exp: now + 86400,
      });
      return sendJson(res, 200, {
        access_token,
        token_type: "bearer",
        expires_in: 86400,
        expires_at: now + 86400,
        refresh_token: `local:${user.id}`,
        user,
      });
    }

    // 3. Local GoTrue /auth/v1/user
    if (req.method === "GET" && url.pathname === "/auth/v1/user") {
      const authHeader = req.headers.authorization || "";
      const token = authHeader.replace(/^Bearer\s+/i, "");
      const payload = verifyJwt(token);
      if (!payload?.sub) return sendJson(res, 401, { message: "Invalid JWT" });
      const user = await findLocalUserByEmailOrSub(payload.sub);
      if (!user) return sendJson(res, 401, { message: "User not found" });
      return sendJson(res, 200, user);
    }

    // 4. Local GoTrue /auth/v1/logout
    if (req.method === "POST" && url.pathname === "/auth/v1/logout") {
      res.writeHead(204);
      res.end();
      return;
    }

    // 5. Proxy /rest/v1/* straight to PostgREST
    if (url.pathname.startsWith("/rest/v1")) {
      const targetPath = url.pathname.slice("/rest/v1".length) || "/";
      const targetUrl = `http://127.0.0.1:${REST_PORT}${targetPath}${url.search}`;
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
      const headers = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (["host", "connection", "content-length"].includes(k.toLowerCase())) continue;
        if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(",") : v;
      }
      const upstream = await fetch(targetUrl, { method: req.method, headers, body });
      const respBuf = Buffer.from(await upstream.arrayBuffer());
      const respHeaders = {};
      upstream.headers.forEach((v, k) => {
        if (k.toLowerCase() !== "transfer-encoding" && k.toLowerCase() !== "content-encoding") {
          respHeaders[k] = v;
        }
      });
      res.writeHead(upstream.status, respHeaders);
      res.end(respBuf);
      return;
    }

    sendJson(res, 404, { message: "Not handled by local Supabase proxy" });
  } catch (e) {
    sendJson(res, 500, { message: e instanceof Error ? e.message : "Proxy error" });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Local Supabase proxy listening on http://127.0.0.1:${PORT} -> PostgREST :${REST_PORT}`);
});
