"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isLocalSupabaseProxy } from "@/lib/local-dev-proxy";
import { createClient } from "@/lib/supabase/server";

export async function switchLocalPersonaAction(form: FormData) {
  if (!isLocalSupabaseProxy()) return;
  const username = String(form.get("persona") ?? "").trim().toLowerCase();
  if (!username) return;
  const supabase = await createClient();
  await supabase.auth.signInWithPassword({ email: `${username}@local.test`, password: "local" });
  revalidatePath("/", "layout");
  const next = String(form.get("redirect_to") ?? "");
  if (next.startsWith("/") && !next.startsWith("//")) redirect(next);
}
