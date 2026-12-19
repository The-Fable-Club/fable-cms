import { notFound } from "next/navigation";
import { EventCoordinatorsPanel } from "@/components/event-coordinators-panel";
import { EventForm } from "@/components/event-form";
import { PosterPanel } from "@/components/poster-panel";
import { requireCan } from "@/lib/auth";
import { isLocalTasksDev } from "@/lib/local-dev";
import { createClient } from "@/lib/supabase/server";
import { getEventFullLocal, listEventCoordinators, listTaskProfiles } from "@/lib/tasks-db";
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

  let event: EventRow | null = null;
  if (isLocalTasksDev()) {
    event = await getEventFullLocal(num);
  } else {
    const supabase = await createClient();
    const { data } = await supabase.from("events").select("*").eq("id", num).maybeSingle();
    event = (data as EventRow | null) ?? null;
  }
  if (!event) notFound();

  const [coordinators, profiles] = await Promise.all([
    listEventCoordinators(num),
    listTaskProfiles(),
  ]);

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold">Edit event</h1>
      <PosterPanel slug={event.slug} eventhubUrl={event.eventhub_url ?? null} />
      <EventCoordinatorsPanel
        eventId={num}
        coordinators={coordinators}
        profiles={profiles}
        canManage={can(admin.role, "manage_event_coordinators")}
      />
      <EventForm action={saveEventAction.bind(null, num)} event={event} author={admin.username} role={admin.role} />
      {(event.draft || can(admin.role, "edit_live_events")) && <DeleteEventPanel action={deleteEventAction.bind(null, num)} slug={event.slug} />}
    </div>
  );
}
