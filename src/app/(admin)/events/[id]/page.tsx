import { notFound } from "next/navigation";
import { EventForm } from "@/components/event-form";
import { PosterPanel } from "@/components/poster-panel";
import { requireCan } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { listEventCoordinators, listTaskProfiles } from "@/lib/tasks-db";
import type { EventRow } from "@/lib/snapshot";
import { deleteEventAction, saveEventAction } from "../../content-actions";
import { DeleteEventPanel } from "@/components/delete-event-panel";
import { can } from "@/lib/roles";

export const metadata = { title: "Edit event" };

export default async function EditEvent({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireCan("edit_draft_events");
  const { id } = await params;
  const num = Number(id);
  if (!Number.isInteger(num)) notFound();
  const supabase = await createClient();
  const [{ data }, coordinators, profiles] = await Promise.all([
    supabase.from("events").select("*").eq("id", num).maybeSingle(),
    listEventCoordinators(num),
    listTaskProfiles(),
  ]);
  if (!data) notFound();
  const event = data as EventRow;
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold">Edit event</h1>
      <PosterPanel slug={event.slug} eventhubUrl={event.eventhub_url ?? null} />
      <EventForm
        action={saveEventAction.bind(null, num)}
        event={event}
        author={admin.username}
        role={admin.role}
        profiles={profiles}
        initialCoordinators={coordinators.map((c) => c.github_username)}
      />
      {(event.draft || can(admin.role, "edit_live_events")) && <DeleteEventPanel action={deleteEventAction.bind(null, num)} slug={event.slug} />}
    </div>
  );
}
