"use client";

import { useCallback, useState } from "react";

type Status = "idle" | "loading" | "success" | "error";

export function WaitlistSection() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState<string | null>(null);

  const onSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (status === "loading") return;
      setMessage(null);
      setStatus("loading");
      try {
        const res = await fetch("/api/waitlist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email }),
        });
        const data = (await res.json()) as { ok?: boolean; duplicate?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          setStatus("error");
          setMessage(typeof data.error === "string" ? data.error : "Something went wrong.");
          return;
        }
        setStatus("success");
        setMessage(
          data.duplicate
            ? "You’re already on the list — we’ll be in touch."
            : "You’re on the list. We’ll email you when early access opens.",
        );
        setEmail("");
      } catch {
        setStatus("error");
        setMessage("Network error. Check your connection and try again.");
      }
    },
    [email, status],
  );

  return (
    <section className="creatr-marketing relative py-20 md:py-28">
      <div className="reveal glass rounded-[1.75rem] border border-violet-500/20 bg-gradient-to-br from-violet-500/[0.08] via-black/40 to-cyan-500/[0.05] p-8 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] md:p-12">
        <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-violet-200/80">Early access</p>
        <h2 className="mt-4 text-balance text-3xl font-semibold tracking-tight text-white md:text-4xl">
          Join the Creatr early access list
        </h2>
        <p className="soft-text mt-4 max-w-2xl text-sm leading-relaxed md:text-base">
          AI-assisted video creation for creators who want to shoot less, edit faster, and publish better.
        </p>

        {status === "success" ? (
          <div
            className="mt-8 rounded-2xl border border-emerald-500/30 bg-emerald-950/35 px-4 py-4 text-sm text-emerald-100"
            role="status"
          >
            {message}
          </div>
        ) : (
          <form onSubmit={onSubmit} className="mt-8 flex max-w-xl flex-col gap-3 sm:flex-row sm:items-stretch">
            <label htmlFor="creatr-waitlist-email" className="sr-only">
              Email address
            </label>
            <input
              id="creatr-waitlist-email"
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              required
              placeholder="you@example.com"
              value={email}
              disabled={status === "loading"}
              onChange={(ev) => setEmail(ev.target.value)}
              className="min-h-[3rem] flex-1 rounded-2xl border border-white/12 bg-black/45 px-4 py-3 text-sm text-zinc-100 outline-none ring-0 placeholder:text-zinc-600 focus:border-violet-400/50 focus:ring-2 focus:ring-violet-500/35 disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={status === "loading"}
              className="btn-primary shrink-0 rounded-2xl px-8 py-3 text-sm font-semibold disabled:opacity-50"
            >
              {status === "loading" ? "Joining…" : "Join list"}
            </button>
          </form>
        )}

        {status === "error" && message ? (
          <p className="mt-4 text-sm text-rose-200/95" role="alert">
            {message}
          </p>
        ) : null}
      </div>
    </section>
  );
}
