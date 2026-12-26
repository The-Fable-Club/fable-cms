import Link from "next/link";
import { notFound } from "next/navigation";
import { EventForm } from "@/components/event-form";
import { PosterPanel } from "@/components/poster-panel";
import { requireCan } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getEventTaskCount, getTaskActor, listEventCoordinators, listTaskProfiles } from "@/lib/tasks-db";
import { eventTasksHref } from "@/lib/tasks";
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
  const [{ data }, coordinators, profiles, taskCount] = await Promise.all([
    supabase.from("events").select("*").eq("id", num).maybeSingle(),
    listEventCoordinators(num),
    listTaskProfiles(),
    getEventTaskCount(num),
  ]);
  if (!data) notFound();
  const event = data as EventRow;
  const actor = await getTaskActor(admin.username, admin.role, profiles, coordinators);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-3xl font-semibold">Edit event</h1>
        <Link
          href={eventTasksHref(actor, event.id)}
          className="inline-flex h-10 items-center border-2 border-ink bg-paper px-4 text-xs font-medium transition-colors hover:bg-ink hover:text-paper"
        >
          View event tasks ({taskCount}) →
        </Link>
      </div>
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
