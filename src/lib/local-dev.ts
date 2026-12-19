// Guard for the strictly local Docker Postgres testing mode (never active in production/staging).
// Requires BOTH NODE_ENV === "development", LOCAL_TASKS_PG === "1", and a loopback-only DB URL.

export const LOCAL_PERSONA_COOKIE = "fable_local_persona";
export const DEFAULT_LOCAL_PERSONA = "sharann-del";

export function isLoopbackDbUrl(raw: string | undefined): boolean {
  if (!raw?.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") return false;
    const host = parsed.hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function isLocalTasksDev(): boolean {
  if (process.env.NODE_ENV !== "development") return false;
  if (process.env.LOCAL_TASKS_PG !== "1") return false;
  return isLoopbackDbUrl(process.env.LOCAL_TASKS_DATABASE_URL);
}
