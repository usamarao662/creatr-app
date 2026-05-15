"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { createClient } from "@/lib/supabase/client";

import { GoogleOAuthButton } from "./GoogleOAuthButton";

type SignupFormProps = {
  initialError?: string;
};

export function SignupForm({ initialError }: SignupFormProps) {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(initialError ?? null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  async function handleEmailSignUp(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setInfoMessage(null);
    setSubmitting(true);
    try {
      const supabase = createClient();
      const redirectTo = new URL("/auth/callback", window.location.origin);
      redirectTo.searchParams.set("next", "/dashboard");

      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: redirectTo.toString(),
          data: { full_name: fullName.trim() || undefined },
        },
      });

      if (error) {
        setFormError(error.message);
        setSubmitting(false);
        return;
      }

      if (data.session) {
        router.push("/dashboard");
        router.refresh();
        return;
      }

      setInfoMessage("Check your email to confirm your account, then sign in.");
      setSubmitting(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Sign-up failed.");
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="mt-8 space-y-6">
        <GoogleOAuthButton label="Continue with Google" />

        <div className="relative flex items-center gap-3">
          <div className="h-px flex-1 bg-white/10" />
          <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">or email</span>
          <div className="h-px flex-1 bg-white/10" />
        </div>

        {formError ? (
          <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200" role="alert">
            {formError}
          </p>
        ) : null}
        {infoMessage ? (
          <p className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100" role="status">
            {infoMessage}
          </p>
        ) : null}

        <form className="space-y-5" noValidate onSubmit={handleEmailSignUp}>
          <div>
            <label className="creatr-label" htmlFor="signup-name">
              Full name
            </label>
            <input
              id="signup-name"
              type="text"
              autoComplete="name"
              placeholder="Alex Creator"
              className="creatr-input"
              value={fullName}
              onChange={(ev) => setFullName(ev.target.value)}
            />
          </div>
          <div>
            <label className="creatr-label" htmlFor="signup-email">
              Email
            </label>
            <input
              id="signup-email"
              type="email"
              autoComplete="email"
              placeholder="you@studio.com"
              className="creatr-input"
              value={email}
              onChange={(ev) => setEmail(ev.target.value)}
              required
            />
          </div>
          <div>
            <label className="creatr-label" htmlFor="signup-password">
              Password
            </label>
            <input
              id="signup-password"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              className="creatr-input"
              value={password}
              onChange={(ev) => setPassword(ev.target.value)}
              required
              minLength={6}
            />
          </div>
          <button type="submit" className="btn-primary w-full px-4 py-3 text-sm" disabled={submitting}>
            {submitting ? (
              <span className="flex items-center justify-center gap-2">
                <span
                  className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-zinc-800 border-t-zinc-200"
                  aria-hidden
                />
                Creating account…
              </span>
            ) : (
              "Create account"
            )}
          </button>
        </form>
      </div>

      <p className="mt-8 text-center text-sm text-zinc-500">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-violet-300 transition hover:text-violet-200">
          Sign in
        </Link>
      </p>
    </>
  );
}
