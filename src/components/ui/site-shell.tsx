import Link from "next/link";

type SiteShellProps = {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
};

export function SiteShell({ title, subtitle, children }: SiteShellProps) {
  return (
    <main className="min-h-screen px-4 py-8 md:px-8">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8">
        <header className="rounded-2xl border border-white/10 bg-black/30 p-4 backdrop-blur-xl md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-[0.2em] text-violet-300">Creatr Studio</p>
              <h1 className="text-2xl font-semibold md:text-3xl">{title}</h1>
              {subtitle ? <p className="mt-1 text-sm text-gray-300">{subtitle}</p> : null}
            </div>
            <nav className="flex items-center gap-2 text-sm">
              <Link className="rounded-full border border-white/15 px-4 py-2 text-gray-200 hover:bg-white/10" href="/">
                Home
              </Link>
              <Link className="rounded-full border border-white/15 px-4 py-2 text-gray-200 hover:bg-white/10" href="/dashboard">
                Dashboard
              </Link>
              <Link className="rounded-full border border-white/15 px-4 py-2 text-gray-200 hover:bg-white/10" href="/upload">
                Upload
              </Link>
            </nav>
          </div>
        </header>
        {children}
      </div>
    </main>
  );
}
