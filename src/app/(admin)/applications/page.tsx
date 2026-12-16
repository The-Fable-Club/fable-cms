import { requireCan } from "@/lib/auth";
import { can } from "@/lib/roles";
import { CURRENT_INTAKE, parseFilters, type Application } from "@/lib/applications";
import { createClient } from "@/lib/supabase/server";
import { ApplicationsView } from "./applications-view";

export const metadata = { title: "Applications" };

export default async function Applications({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; team?: string; pref?: string; intake?: string; q?: string; expand?: string }>;
}) {
  const me = await requireCan("read_signups");
  const triage = can(me.role, "triage_signups");
  const sp = await searchParams;
  const f = parseFilters(sp);
  // cards are folded to a summary unless "Expand all" is on; it rides along in every link so filters keep it
  const expand = sp.expand === "1";

  const supabase = await createClient();
  const { data, error } = await supabase.from("applications").select("*").order("created_at", { ascending: false }).limit(2000);
  const all = (data ?? []) as Application[];
  const intakes = [...new Set([CURRENT_INTAKE, ...all.map((a) => a.intake ?? "")].filter(Boolean))];

  return <ApplicationsView all={all} filters={f} expand={expand} triage={triage} intakes={intakes} errorMessage={error?.message ?? null} />;
}
