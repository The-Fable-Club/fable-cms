"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isLocalSupabaseProxy } from "@/lib/local-dev-proxy";
import { createClient } from "@/lib/supabase/server";

export type LocalAuthState = { message: string | null };

export async function switchLocalPersonaAction(_prev: LocalAuthState, form: FormData): Promise<LocalAuthState> {
  if (!isLocalSupabaseProxy()) return { message: "Local proxy is not active." };
  const username = String(form.get("persona") ?? "").trim().toLowerCase();
  if (!username) return { message: "Select a persona first." };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email: `${username}@local.test`, password: "local" });
  if (error) return { message: `Could not switch to @${username}: ${error.message}` };
  revalidatePath("/", "layout");
  const next = String(form.get("redirect_to") ?? "");
  if (next.startsWith("/") && !next.startsWith("//")) redirect(next);
  return { message: null };
}
