import "server-only";
import { publicEnv } from "@/lib/env";

export type LocalPersonaOption = {
  username: string;
  displayName: string;
  cmsRole: string;
  taskRole: string;
  department: string | null;
};

/** True ONLY in development when NEXT_PUBLIC_SUPABASE_URL points to the local loopback PostgREST proxy. */
export function isLocalSupabaseProxy(): boolean {
  if (process.env.NODE_ENV !== "development") return false;
  try {
    const u = new URL(publicEnv().url);
    return u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  } catch {
    return false;
  }
}

export async function fetchLocalPersonas(): Promise<LocalPersonaOption[]> {
  if (!isLocalSupabaseProxy()) return [];
  try {
    const base = new URL(publicEnv().url).origin;
    const res = await fetch(`${base}/local/personas`, { cache: "no-store" });
    if (!res.ok) return [];
    return (await res.json()) as LocalPersonaOption[];
  } catch {
    return [];
  }
}
