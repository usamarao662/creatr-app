"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";

import { createClient } from "@/lib/supabase/client";
import { startNewProjectFlow } from "@/lib/project/create-project-flow";

type Props = {
  className?: string;
  /** Where to send the user after clearing (default: upload). */
  nextHref?: string;
  children?: React.ReactNode;
};

export function StartNewProjectButton(props: Props) {
  const { className, nextHref = "/upload", children } = props;
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onClick = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const uid = session?.user?.id;
      if (!uid) {
        setError("Sign in to start a project.");
        return;
      }
      const result = await startNewProjectFlow(supabase, uid);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.push(nextHref);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }, [busy, nextHref, router, supabase]);

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        disabled={busy}
        onClick={() => void onClick()}
        className={
          className ??
          "w-full rounded-2xl border border-white/12 bg-white/[0.06] px-3 py-2.5 text-center text-sm font-medium text-zinc-200 transition hover:border-white/20 hover:bg-white/[0.09] hover:text-white disabled:opacity-50"
        }
      >
        {children ?? (busy ? "Starting…" : "Start New Project")}
      </button>
      {error ? <p className="text-center text-[10px] text-rose-300/90">{error}</p> : null}
    </div>
  );
}
