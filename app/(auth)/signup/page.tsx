import type { Metadata } from "next";
import Link from "next/link";

import { SignupForm } from "@/components/auth/SignupForm";
import { getSupabasePublicEnv } from "@/lib/supabase/env";

export const metadata: Metadata = {
  title: "Create account",
  description: "Create a Creatr account with Google or email.",
};

type SearchParams = Record<string, string | string[] | undefined>;

function firstParam(v: string | string[] | undefined): string | undefined {
  if (v === undefined) return undefined;
  return Array.isArray(v) ? v[0] : v;
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const shell = {
  kicker: { color: "#a1a1aa", fontSize: 11, fontWeight: 600, letterSpacing: "0.22em", textTransform: "uppercase" as const, margin: 0 },
  title: { color: "#fafafa", fontSize: 28, fontWeight: 600, margin: "12px 0 0", lineHeight: 1.2 },
  subtitle: { color: "#a1a1aa", fontSize: 14, margin: "10px 0 0", lineHeight: 1.5 },
  envWarn: {
    color: "#fecaca",
    backgroundColor: "rgba(127, 29, 29, 0.25)",
    border: "1px solid rgba(248, 113, 113, 0.35)",
    borderRadius: 8,
    padding: "10px 12px",
    fontSize: 13,
    lineHeight: 1.45,
    marginTop: 16,
  },
} as const;

export default async function SignupPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const q = await searchParams;
  const raw = firstParam(q.error);
  const initialError = raw ? safeDecode(raw) : undefined;
  const envOk = getSupabasePublicEnv() !== null;

  return (
    <main
      className="flex min-h-dvh flex-col justify-center px-4 py-14 sm:px-6"
      style={{ backgroundColor: "#020204", color: "#f4f4f5" }}
    >
      <div className="mx-auto w-full max-w-[440px] creatr-auth-card p-8 md:p-10">
        <p style={shell.kicker}>Creatr</p>
        <h1 style={shell.title}>Create account</h1>
        <p style={shell.subtitle}>Start your studio workspace in minutes.</p>

        {!envOk ? (
          <p style={shell.envWarn} role="alert">
            Supabase env is missing. Add <code style={{ color: "#fee2e2" }}>NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
            <code style={{ color: "#fee2e2" }}>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> to <code style={{ color: "#fee2e2" }}>.env.local</code>, then restart{" "}
            <code style={{ color: "#fee2e2" }}>npm run dev</code>. If the page was blank before, also run{" "}
            <code style={{ color: "#fee2e2" }}>rm -rf .next</code> once to clear a broken dev cache.
          </p>
        ) : null}

        <SignupForm initialError={initialError} />
      </div>
      <Link
        href="/"
        className="creatr-btn-ghost mx-auto mt-8 block w-full max-w-[440px] text-center text-sm font-medium transition hover:text-zinc-300"
        style={{ color: "#a1a1aa" }}
      >
        ← Back to home
      </Link>
    </main>
  );
}
