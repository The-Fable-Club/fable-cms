import Link from "next/link";
import { TaskProfileRowForm } from "@/components/task-profile-row";
import { requireCan } from "@/lib/auth";
import { listTaskProfiles } from "@/lib/tasks-db";

export const metadata = { title: "Task Team Roster" };

export default async function TaskTeamPage() {
  // Strictly CMS admins & owners only (club board/lead gives zero access here).
  await requireCan("manage_task_team");
  const profiles = await listTaskProfiles();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold">Task Team Roster</h1>
        <Link href="/tasks" className="text-sm underline underline-offset-4 hover:text-clay-deep">
          Back to Tasks
        </Link>
      </div>

      <p className="border-2 border-ink bg-paper-raised p-4 text-sm text-ink/80">
        <strong>Club roles apply only inside Tasks.</strong> Assigning someone as <strong>Board</strong> or <strong>Dept Lead</strong> here does{" "}
        <em>not</em> give them any extra CMS permissions outside the Tasks tab. To control who can sign in to the CMS or edit events, use{" "}
        <Link href="/admins" className="underline underline-offset-4 hover:text-clay-deep">
          People
        </Link>
        . Only CMS Admins and Owners can edit this roster.
      </p>

      {profiles.length === 0 ? (
        <p className="text-ink/60">No roster entries found yet.</p>
      ) : (
        <ul className="divide-y-2 divide-ink border-2 border-ink">
          {profiles.map((p) => (
            <TaskProfileRowForm key={p.github_username} profile={p} />
          ))}
        </ul>
      )}
    </div>
  );
}
