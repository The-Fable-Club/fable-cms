// Starts the local Supabase auth/PostgREST proxy + Next.js dev server against the
// local Docker Postgres database clone, with zero cloud secrets or remote contact.
//
// Usage:
//   node scripts/local-pg.mjs up     # once (or reset) to start Docker DB + PostgREST
//   npm run dev:local                # starts proxy on :54391 and CMS on http://localhost:3006

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { LOCAL_ANON_JWT } from "./local-pg.mjs";

const port = process.argv[2] || "3006";
const proxyPort = process.env.LOCAL_PROXY_PORT || "54391";

// Blank every var defined in .env.local so Next.js never reads production keys/URLs.
const env = { ...process.env };
const dotEnvLocal = resolve(import.meta.dirname, "../.env.local");
if (existsSync(dotEnvLocal)) {
  for (const line of readFileSync(dotEnvLocal, "utf8").split(/\r?\n/)) {
    const key = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1];
    if (key) env[key] = "";
  }
}

env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${proxyPort}`;
env.NEXT_PUBLIC_SUPABASE_ANON_KEY = LOCAL_ANON_JWT;
env.LOCAL_PROXY_PORT = proxyPort;

const proxy = spawn(process.execPath, [resolve(import.meta.dirname, "local-supabase-proxy.mjs")], {
  stdio: "inherit",
  env,
});

const nextBin = resolve(import.meta.dirname, "../node_modules/.bin/next");
const next = spawn(nextBin, ["dev", "-p", port], {
  stdio: "inherit",
  env,
});

function shutdown(code = 0) {
  proxy.kill("SIGTERM");
  next.kill("SIGTERM");
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
next.on("exit", (code) => shutdown(code ?? 0));
proxy.on("exit", (code) => {
  if (code && code !== 0) shutdown(code);
});
