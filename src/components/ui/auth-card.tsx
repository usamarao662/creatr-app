import Link from "next/link";

type AuthCardProps = {
  title: string;
  description: string;
  ctaLabel: string;
  altLabel: string;
  altHref: string;
  altHrefLabel: string;
};

export function AuthCard({
  title,
  description,
  ctaLabel,
  altLabel,
  altHref,
  altHrefLabel,
}: AuthCardProps) {
  return (
    <section className="creatr-auth-card relative overflow-hidden p-8 md:p-11">
      <div
        className="pointer-events-none absolute -right-24 -top-28 h-56 w-56 rounded-full bg-[radial-gradient(circle_at_30%_30%,rgba(157,139,252,0.22),transparent_65%)] blur-3xl"
        aria-hidden
      />
      <div
        className="pointer-events-none absolute -bottom-20 -left-16 h-44 w-44 rounded-full bg-[radial-gradient(circle_at_70%_70%,rgba(56,189,248,0.12),transparent_70%)] blur-3xl"
        aria-hidden
      />
      <div className="relative">
        <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[color:var(--text-muted)]">Creatr</p>
        <h2 className="mt-3 text-2xl font-semibold tracking-tight text-[color:var(--text-primary)] md:text-[1.75rem] md:leading-snug">
          {title}
        </h2>
        <p className="soft-text mt-2.5 text-sm leading-relaxed md:text-[0.9375rem]">{description}</p>
        <form className="mt-9 space-y-5">
          <div>
            <label className="creatr-label" htmlFor="auth-email">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              placeholder="you@creator.com"
              className="creatr-input"
              autoComplete="email"
            />
          </div>
          <div>
            <label className="creatr-label" htmlFor="auth-password">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              placeholder="••••••••"
              className="creatr-input"
              autoComplete="current-password"
            />
          </div>
          <button type="button" className="btn-primary w-full px-4 py-3 text-sm">
            {ctaLabel}
          </button>
        </form>
        <p className="mt-9 text-center text-sm text-[color:var(--text-muted)]">
          {altLabel}{" "}
          <Link
            className="font-medium text-[color:var(--accent-bright)] underline-offset-4 transition hover:text-white hover:underline"
            href={altHref}
          >
            {altHrefLabel}
          </Link>
        </p>
      </div>
    </section>
  );
}
