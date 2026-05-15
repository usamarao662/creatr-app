import Link from "next/link";

import { RenderStatusBanner } from "@/components/shell/RenderStatusBanner";
import { StartNewProjectButton } from "@/components/shell/StartNewProjectButton";

const NAV = [
  { href: "/dashboard", label: "Dashboard", description: "Overview" },
  { href: "/mvp", label: "MVP", description: "Checklist" },
  { href: "/upload", label: "Upload", description: "Clips" },
  { href: "/prompt", label: "Prompt", description: "Direction" },
  { href: "/processing", label: "Process", description: "Pipeline" },
  { href: "/preview", label: "Preview", description: "Export" },
] as const;

export type WorkspaceNavHref = (typeof NAV)[number]["href"];

type WorkspaceShellProps = {
  children: React.ReactNode;
  activeHref: WorkspaceNavHref;
};

/**
 * App workspace frame: persistent sidebar + scrollable main (Linear / Arc–style).
 * Use on dashboard, upload, prompt, processing, and preview routes.
 */
export function WorkspaceShell({ children, activeHref }: WorkspaceShellProps) {
  return (
    <div className="flex min-h-dvh w-full max-w-[100vw] flex-col bg-transparent md:flex-row">
      <aside className="z-30 flex shrink-0 flex-col border-b border-[color:var(--sidebar-edge)] bg-[color:var(--bg-elevated)]/90 shadow-creatr-sidebar backdrop-blur-2xl md:sticky md:top-0 md:max-h-dvh md:w-[272px] md:overflow-y-auto md:border-b-0 md:border-r md:border-[color:var(--sidebar-edge)] md:px-5 md:py-9">
        <div className="border-b border-[color:var(--sidebar-edge)] px-4 py-4 md:border-0 md:px-1 md:py-0">
          <Link
            href="/"
            className="group flex items-center gap-3 rounded-2xl px-2 py-2 transition hover:bg-white/[0.05]"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 via-violet-600 to-indigo-600 text-sm font-bold text-white shadow-lg shadow-violet-950/45 ring-1 ring-white/15 transition group-hover:shadow-creatr-glow">
              C
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold tracking-tight text-zinc-50">Creatr</p>
              <p className="truncate text-[11px] font-medium tracking-wide text-zinc-500">Studio</p>
            </div>
          </Link>
        </div>

        <nav
          className="flex gap-1.5 overflow-x-auto px-3 py-3 md:flex-col md:overflow-visible md:px-1 md:py-7"
          aria-label="Workspace"
        >
          {NAV.map((item) => {
            const active = item.href === activeHref;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`creatr-nav-item flex min-w-[7.5rem] shrink-0 flex-col rounded-2xl px-3.5 py-2.5 md:min-w-0 md:flex-row md:items-center md:gap-3 ${
                  active
                    ? "bg-white/[0.11] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] ring-1 ring-white/[0.12]"
                    : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100"
                }`}
              >
                <span className="text-[13px] font-medium tracking-tight">{item.label}</span>
                <span className={`hidden text-[11px] md:inline ${active ? "text-zinc-400" : "text-zinc-600"}`}>
                  {item.description}
                </span>
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto hidden space-y-2 border-t border-[color:var(--sidebar-edge)] p-4 md:block">
          <StartNewProjectButton />
          <Link
            href="/"
            className="creatr-btn-ghost block rounded-2xl px-3 py-2.5 text-center text-sm font-medium text-zinc-500 transition hover:bg-white/[0.05] hover:text-zinc-200"
          >
            ← Landing
          </Link>
        </div>
      </aside>

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="pointer-events-none absolute inset-0 -z-10 opacity-[0.32]">
          <div className="grid-overlay h-full w-full" aria-hidden />
        </div>
        <main
          id="main-content"
          className="creatr-main flex-1 overflow-x-hidden overflow-y-auto px-4 py-7 sm:px-6 md:px-10 md:py-10 lg:px-12"
        >
          <div className="creatr-container mx-auto w-full max-w-6xl">
            <RenderStatusBanner />
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
