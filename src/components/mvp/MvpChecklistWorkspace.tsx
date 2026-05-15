"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { StartNewProjectButton } from "@/components/shell/StartNewProjectButton";
import { createClient } from "@/lib/supabase/client";
import {
  readMvpDownloadComplete,
  readProjectBrief,
  type ProjectBrief,
} from "@/lib/project/brief";

type StepId = "auth" | "upload" | "prompt" | "transcription" | "render" | "download";

type Step = {
  id: StepId;
  label: string;
  href: string;
  done: boolean;
  note?: string;
};

export function MvpChecklistWorkspace() {
  const supabase = useMemo(() => createClient(), []);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [brief, setBrief] = useState<ProjectBrief | null>(null);
  const [downloadDone, setDownloadDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void supabase.auth.getUser().then(({ data }) => {
      if (!cancelled) setSignedIn(Boolean(data.user));
    });
    const refreshLocal = () => {
      setBrief(readProjectBrief());
      setDownloadDone(readMvpDownloadComplete());
    };
    refreshLocal();
    const onRefresh = () => refreshLocal();
    window.addEventListener("creatr-mvp-refresh", onRefresh);
    window.addEventListener("focus", onRefresh);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === "creatr:projectBrief" || ev.key?.startsWith("creatr:")) refreshLocal();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      cancelled = true;
      window.removeEventListener("creatr-mvp-refresh", onRefresh);
      window.removeEventListener("focus", onRefresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [supabase]);

  const steps: Step[] = useMemo(() => {
    const hasUpload = Boolean(brief?.videoStoragePaths?.length);
    const hasPrompt = Boolean(brief?.editingPrompt?.trim());
    const hasTranscript =
      Boolean(brief?.transcriptSegments?.length) ||
      Boolean(brief?.transcript?.trim()) ||
      Boolean(brief?.transcribedAt);
    const transcriptErr = brief?.transcriptError?.trim();
    const hasRender = Boolean(brief?.lastRenderStoragePath);

    return [
      {
        id: "auth",
        label: "Auth",
        href: "/login",
        done: signedIn === true,
        note: signedIn === false ? "Sign in" : signedIn === null ? "Checking…" : undefined,
      },
      {
        id: "upload",
        label: "Upload",
        href: "/upload",
        done: hasUpload,
      },
      {
        id: "prompt",
        label: "Prompt",
        href: "/prompt",
        done: hasPrompt && hasUpload,
      },
      {
        id: "transcription",
        label: "Transcription",
        href: "/processing",
        done: hasTranscript && !transcriptErr,
        note: transcriptErr ? `Issue: ${transcriptErr}` : undefined,
      },
      {
        id: "render",
        label: "Safe Render",
        href: "/preview",
        done: hasRender,
        note: hasRender ? undefined : "Use Preview → Safe render export",
      },
      {
        id: "download",
        label: "Download",
        href: "/preview",
        done: downloadDone && hasRender,
        note: !hasRender ? "Complete a render first" : !downloadDone ? "Download from Preview" : undefined,
      },
    ];
  }, [brief, downloadDone, signedIn]);

  const doneCount = steps.filter((s) => s.done).length;

  return (
    <div className="mx-auto max-w-lg space-y-8 pb-16">
      <header className="space-y-2 border-b border-white/[0.08] pb-8">
        <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Stable MVP</p>
        <h1 className="text-3xl font-semibold tracking-tight text-white">Demo checklist</h1>
        <p className="text-sm text-zinc-500">
          Default path: Upload → Prompt → Safe Render → Download. {doneCount}/{steps.length} complete.
        </p>
      </header>

      <ol className="space-y-3">
        {steps.map((s, i) => (
          <li key={s.id}>
            <Link
              href={s.href}
              className={`flex items-start gap-4 rounded-2xl border px-4 py-4 transition ${
                s.done
                  ? "border-emerald-500/25 bg-emerald-950/20"
                  : "border-white/[0.08] bg-black/30 hover:border-white/15 hover:bg-black/40"
              }`}
            >
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
                  s.done ? "bg-emerald-500/25 text-emerald-200" : "bg-white/[0.06] text-zinc-500"
                }`}
                aria-hidden
              >
                {s.done ? "✓" : i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-zinc-100">{s.label}</p>
                {s.note ? <p className="mt-1 text-xs text-zinc-500">{s.note}</p> : null}
              </div>
            </Link>
          </li>
        ))}
      </ol>

      <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-black/25 p-5">
        <p className="text-sm font-medium text-zinc-200">Start over</p>
        <p className="text-xs text-zinc-500">Clears this browser session&apos;s project (clips list, prompt, render prefs).</p>
        <StartNewProjectButton />
      </div>

      <p className="text-center text-xs text-zinc-600">
        <Link href="/dashboard" className="text-zinc-400 underline-offset-2 hover:text-zinc-200 hover:underline">
          Full workspace
        </Link>
      </p>
    </div>
  );
}
