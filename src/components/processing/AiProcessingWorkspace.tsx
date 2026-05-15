"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import {
  LENGTH_OPTIONS,
  mergeProjectBrief,
  MOOD_OPTIONS,
  PLATFORM_OPTIONS,
  readProjectBrief,
  STYLE_OPTIONS,
  type ProjectBrief,
} from "@/lib/project/brief";

const PIPELINE_STEPS = [
  "Analyzing clips",
  "Detecting hook moments",
  "Building story structure",
  "Matching pacing to platform",
  "Generating captions",
  "Applying cinematic rhythm",
  "Optimizing retention flow",
] as const;

const STEP_DWELL_MS_NORMAL = [1250, 1550, 1350, 1650, 1450, 1550, 1400] as const;
const STEP_DWELL_MS_FAST = [180, 200, 180, 220, 180, 200, 180] as const;

const EST_TOTAL_SEC = (STEP_DWELL_MS_NORMAL.reduce((a, b) => a + b, 0) / 1000).toFixed(0);

function labelFor<T extends string | number>(options: { id: T; label: string }[], id: T): string {
  return options.find((o) => o.id === id)?.label ?? String(id);
}

export function AiProcessingWorkspace() {
  const router = useRouter();
  const [brief, setBrief] = useState<ProjectBrief | null>(null);
  const [activeStep, setActiveStep] = useState(0);
  const [percent, setPercent] = useState(0);
  const [phase, setPhase] = useState<"idle" | "running" | "complete">("idle");
  const [reducedMotion, setReducedMotion] = useState(false);
  const cancelledRef = useRef(false);
  const transcribePromiseRef = useRef<Promise<void> | null>(null);
  const [captionStatus, setCaptionStatus] = useState<"idle" | "running" | "done" | "error">("idle");
  const [captionHint, setCaptionHint] = useState<string | null>(null);

  useEffect(() => {
    setBrief(readProjectBrief());
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const fn = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, []);

  useEffect(() => {
    if (!brief) {
      transcribePromiseRef.current = Promise.resolve();
      return;
    }
    if (!brief.videoStoragePaths?.length) {
      transcribePromiseRef.current = Promise.resolve();
      setCaptionStatus("done");
      setCaptionHint("No video path — skipped transcription.");
      return;
    }
    if (brief.transcript && brief.transcript.trim().length > 0) {
      transcribePromiseRef.current = Promise.resolve();
      setCaptionStatus("done");
      return;
    }

    const path = brief.videoStoragePaths[0];
    setCaptionStatus("running");
    transcribePromiseRef.current = (async () => {
      try {
        const res = await fetch("/api/transcribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ storagePath: path }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          text?: string;
          language?: string | null;
          segments?: ProjectBrief["transcriptSegments"];
          model?: string;
          sourcePath?: string;
        };
        if (!res.ok || !data.ok) {
          const err = data.error ?? `HTTP ${res.status}`;
          setCaptionStatus("error");
          setCaptionHint(err);
          mergeProjectBrief({
            transcriptError: err,
            transcript: null,
            transcribedAt: new Date().toISOString(),
            transcriptSourcePath: path,
          });
          return;
        }
        setCaptionStatus("done");
        setCaptionHint(null);
        mergeProjectBrief({
          transcript: data.text ?? "",
          transcriptSegments: Array.isArray(data.segments) ? data.segments : [],
          transcriptLanguage: data.language ?? null,
          transcriptModel: data.model ?? "whisper-1",
          transcribedAt: new Date().toISOString(),
          transcriptSourcePath: data.sourcePath ?? path,
          transcriptError: null,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Network error";
        setCaptionStatus("error");
        setCaptionHint(msg);
        mergeProjectBrief({
          transcriptError: msg,
          transcribedAt: new Date().toISOString(),
          transcriptSourcePath: path,
        });
      }
    })();
  }, [brief]);

  useEffect(() => {
    cancelledRef.current = false;
    if (!brief) return;

    const dwells = reducedMotion ? STEP_DWELL_MS_FAST : STEP_DWELL_MS_NORMAL;

    const run = async () => {
      setPhase("running");
      setPercent(0);

      for (let i = 0; i < PIPELINE_STEPS.length; i++) {
        if (cancelledRef.current) return;
        setActiveStep(i);
        setPercent((i / PIPELINE_STEPS.length) * 100);
        const ms = dwells[i] ?? 1400;
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, ms);
        });
        if (cancelledRef.current) return;
        setPercent(((i + 1) / PIPELINE_STEPS.length) * 100);
      }

      if (cancelledRef.current) return;
      setActiveStep(PIPELINE_STEPS.length);
      setPercent(100);
      setPhase("complete");
      if (transcribePromiseRef.current) {
        await transcribePromiseRef.current.catch(() => {});
      }
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, reducedMotion ? 400 : 1200);
      });
      if (!cancelledRef.current) router.push("/preview");
    };

    void run();
    return () => {
      cancelledRef.current = true;
    };
  }, [brief, router, reducedMotion]);

  if (!brief) {
    return (
      <div className="page-shell mx-auto max-w-lg space-y-6 text-center">
        <p className="text-sm text-zinc-400">No project brief found. Complete the creative prompt flow first.</p>
        <Link href="/prompt" className="btn-primary inline-flex px-6 py-2.5 text-sm">
          Go to prompt
        </Link>
      </div>
    );
  }

  const briefTags = [
    labelFor(PLATFORM_OPTIONS, brief.platform),
    labelFor(STYLE_OPTIONS, brief.style),
    labelFor(MOOD_OPTIONS, brief.mood),
    labelFor(LENGTH_OPTIONS, brief.lengthSec),
  ].join(" · ");

  return (
    <div className="relative mx-auto max-w-3xl space-y-10 pb-16 pt-4">
      <div
        className="pointer-events-none absolute -inset-x-20 -top-24 h-72 rounded-[50%] opacity-90 blur-3xl"
        style={{
          background:
            "radial-gradient(ellipse at 50% 0%, rgba(139, 92, 246, 0.35), transparent 55%), radial-gradient(ellipse at 80% 40%, rgba(34, 211, 238, 0.12), transparent 45%)",
        }}
        aria-hidden
      />

      <header className="relative text-center">
        <p className="text-[11px] font-semibold uppercase tracking-[0.35em] text-violet-300/80">Creatr intelligence</p>
        <h1 className="mt-3 text-balance text-3xl font-semibold tracking-tight text-white md:text-4xl">
          Neural edit pipeline
        </h1>
        <p className="soft-text mx-auto mt-3 max-w-xl text-sm leading-relaxed md:text-base">
          Timeline is simulated;{" "}
          <span className="text-zinc-200">OpenAI Whisper</span> runs in parallel on your first uploaded clip to build
          real captions saved with this project.
        </p>
        <p className="mx-auto mt-4 max-w-xl text-xs leading-relaxed text-zinc-500">{briefTags}</p>
      </header>

      <div className="relative rounded-2xl border border-cyan-500/20 bg-cyan-950/15 px-4 py-3 text-sm text-cyan-100/90 shadow-inner">
        <p className="font-medium text-cyan-50">Caption engine · Whisper</p>
        <p className="mt-1 text-xs leading-relaxed text-cyan-100/75">
          {captionStatus === "running" &&
            "Optimizing audio for transcription (when needed), then OpenAI Whisper — your original file in Storage is not modified."}
          {captionStatus === "done" && "Transcript saved — open Preview to read captions and enable the subtitle track."}
          {captionStatus === "error" &&
            (captionHint ??
              "Transcription failed. Check OPENAI_API_KEY, FFmpeg availability (server), and route timeouts for very long clips.")}
          {captionStatus === "idle" && "Preparing transcription…"}
        </p>
      </div>

      <section className="relative overflow-hidden rounded-3xl border border-white/[0.1] bg-zinc-950/70 p-6 shadow-[0_0_0_1px_rgba(255,255,255,0.04)_inset,0_32px_80px_-32px_rgba(0,0,0,0.85)] backdrop-blur-xl md:p-10">
        <div
          className="creatr-shimmer-slow pointer-events-none absolute inset-0 bg-[linear-gradient(105deg,transparent_35%,rgba(139,92,246,0.08)_50%,transparent_65%)] bg-[length:220%_100%] opacity-70"
          aria-hidden
        />

        <div className="relative">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">Pipeline progress</p>
              <p className="mt-1 font-mono text-3xl font-semibold tabular-nums tracking-tight text-white">
                {Math.round(percent)}
                <span className="text-lg text-zinc-500">%</span>
              </p>
            </div>
            <div
              className={`rounded-full border px-3 py-1 text-xs font-medium uppercase tracking-wide transition duration-500 ${
                phase === "complete"
                  ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                  : "border-violet-400/35 bg-violet-500/15 text-violet-200"
              }`}
            >
              {phase === "complete" ? "Complete" : phase === "running" ? "Processing" : "Idle"}
            </div>
          </div>

          <div className="mt-6 h-3 overflow-hidden rounded-full bg-black/60 ring-1 ring-inset ring-white/[0.08]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-500 to-cyan-400 transition-[width] duration-700 ease-out"
              style={{
                width: `${percent}%`,
                boxShadow: "0 0 24px rgba(167, 139, 250, 0.35)",
              }}
            />
          </div>
          <p className="mt-2 text-right text-[11px] text-zinc-500">Typical run ~{EST_TOTAL_SEC}s · respects reduced motion</p>
        </div>

        <ul className="relative mt-10 space-y-2.5">
          {PIPELINE_STEPS.map((label, index) => {
            const done = activeStep > index || phase === "complete";
            const active = activeStep === index && phase === "running";

            return (
              <li
                key={label}
                className={`flex items-center gap-4 rounded-2xl border px-4 py-3.5 transition-all duration-500 ease-out ${
                  done
                    ? "border-emerald-500/25 bg-emerald-950/20"
                    : active
                      ? "border-violet-400/35 bg-violet-950/30 shadow-[0_0_32px_-8px_rgba(139,92,246,0.35)]"
                      : "border-white/[0.06] bg-black/25 opacity-55"
                }`}
              >
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-xs font-bold ${
                    done
                      ? "border-emerald-400/40 bg-emerald-500/20 text-emerald-200"
                      : active
                        ? "border-violet-400/50 bg-violet-500/25 text-violet-100"
                        : "border-white/10 bg-white/[0.04] text-zinc-500"
                  }`}
                  aria-hidden
                >
                  {done ? "✓" : active ? "●" : index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-medium ${done ? "text-emerald-100" : active ? "text-white" : "text-zinc-500"}`}>
                    {label}
                  </p>
                  {active ? (
                    <p className="mt-0.5 text-[11px] text-violet-200/80">
                      {label === "Generating captions" && captionStatus === "running"
                        ? "Optimizing audio for transcription, then Whisper…"
                        : "Running inference pass…"}
                    </p>
                  ) : done ? (
                    <p className="mt-0.5 text-[11px] text-emerald-200/70">Checkpoint saved</p>
                  ) : (
                    <p className="mt-0.5 text-[11px] text-zinc-600">Queued</p>
                  )}
                </div>
                {active ? (
                  <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.8)]" />
                ) : null}
              </li>
            );
          })}
        </ul>

        {phase === "complete" ? (
          <p className="relative mt-8 text-center text-sm text-zinc-400">Opening preview…</p>
        ) : (
          <p className="relative mt-8 text-center text-xs text-zinc-600">
            This tab will route automatically when the sequence finishes.
          </p>
        )}
      </section>

      <div className="relative flex flex-wrap justify-center gap-3">
        <Link href="/prompt" className="btn-secondary px-5 py-2.5 text-sm">
          Back to brief
        </Link>
        <Link href="/preview" className="btn-primary px-5 py-2.5 text-sm">
          Skip to preview
        </Link>
      </div>
    </div>
  );
}
