"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { LOCAL_PERSONA_COOKIE, isLocalTasksDev } from "@/lib/local-dev";

export async function switchLocalPersonaAction(form: FormData) {
  if (!isLocalTasksDev()) return;
  const username = String(form.get("persona") ?? "").trim().toLowerCase();
  if (!username) return;
  const store = await cookies();
  store.set(LOCAL_PERSONA_COOKIE, username, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });
  revalidatePath("/", "layout");
}
