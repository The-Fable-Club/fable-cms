import Link from "next/link";
import { LocalPersonaBar } from "@/components/local-persona-bar";
import { requireAdmin } from "@/lib/auth";
import { isLocalTasksDev } from "@/lib/local-dev";
import { listLocalPersonas } from "@/lib/local-tasks-pg";
import { ROLE_INFO, navFor } from "@/lib/roles";

// Everything inside (admin) requires a signed-in admin, checked here on the
// server for every request (the proxy only does a first, cheap redirect).
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();
  const localDev = isLocalTasksDev();
  const personas = localDev ? await listLocalPersonas() : [];

  return (
    <div className="min-h-dvh">
      {localDev && <LocalPersonaBar current={admin.username} personas={personas} />}
      <header className="flex items-center justify-between gap-4 border-b-2 border-ink px-6 py-3">
        <div className="flex items-baseline gap-3">
          <span className="text-lg font-semibold">Fable CMS</span>
          <span className="font-mono text-xs uppercase tracking-widest text-ink/50">thefableclub.com</span>
        </div>
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-2 text-sm">
            {admin.avatar && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={admin.avatar} alt="" className="size-7 rounded-full border border-ink/20" />
            )}
            <span className="font-medium">@{admin.username}</span>
            <span className="bg-ink px-1.5 py-0.5 font-mono text-[0.65rem] uppercase tracking-wider text-paper">
              {ROLE_INFO[admin.role].label}
            </span>
          </span>
          <form action="/auth/signout" method="post">
            <button type="submit" className="text-sm underline underline-offset-4 hover:text-clay-deep">
              Sign out
            </button>
          </form>
        </div>
      </header>
      <nav aria-label="Sections" className="flex flex-wrap gap-x-6 gap-y-1 border-b-2 border-ink px-6 py-2 text-sm font-medium">
        {navFor(admin.role).map(({ href, label }) => (
          <Link key={href} href={href} className="py-1 underline-offset-4 hover:text-clay-deep hover:underline">
            {label}
          </Link>
        ))}
      </nav>
      <main className="mx-auto max-w-5xl px-6 py-10">{children}</main>
    </div>
  );
}
