"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  AI_DIRECTOR_STORYTELLING_KEYS,
  DEFAULT_CREATOR_RENDER_CONTROLS,
  LENGTH_OPTIONS,
  mergeCreatorRenderControls,
  mergeProjectBrief,
  MOOD_OPTIONS,
  PLATFORM_OPTIONS,
  readActiveProjectId,
  readProjectBrief,
  markMvpDownloadComplete,
  STORAGE_PREVIEW_RENDER_MODE,
  STYLE_OPTIONS,
  type AiDirectorPlan,
  type AiDirectorStorytellingKey,
  type AiEditTimelinePlan,
  type BriefPlatform,
  type CreatorRenderControls,
  type ProjectBrief,
  type VideoAnalysis,
  VIDEO_CONTENT_TYPE_LABELS,
  getEditStylePreset,
} from "@/lib/project/brief";
import { segmentsToWebVtt } from "@/lib/captions/webvtt";
import {
  collectHookOptionLines,
  previewAudienceScoresFromPsychology,
  type PreviewAudienceScores,
} from "@/lib/psychology/preview-audience";
import { resolveSafeRenderPrimaryFallback, resolveSafeRenderSourcePlan } from "@/lib/render/safe-render-sources";
import { createClient } from "@/lib/supabase/client";
import { RENDERED_VIDEOS_BUCKET, VIDEO_BUCKET } from "@/lib/storage/constants";
import {
  buildSuggestedFix,
  type RenderFailureAttemptDiagnostics,
  type RenderFailureDiagnosticsPayload,
  type RenderSessionDiagnostics,
} from "@/lib/render/render-failure-diagnostics";

import { AudioLibrarySection } from "@/components/preview/AudioLibrarySection";
import { CreatorControlPanel } from "@/components/preview/CreatorControlPanel";
import { VideoAgentPanel } from "@/components/preview/VideoAgentPanel";
import { trackBackgroundRender, useProjectRenderPoll } from "@/hooks/use-project-render-poll";
import { StartNewProjectButton } from "@/components/shell/StartNewProjectButton";

const SIGNED_URL_SEC = 3600;

const DEMO_FALLBACK_VIDEO =
  "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4";

class RenderStreamError extends Error {
  readonly diagnostics: RenderFailureDiagnosticsPayload | null;
  constructor(message: string, diagnostics: RenderFailureDiagnosticsPayload | null) {
    super(message);
    this.name = "RenderStreamError";
    this.diagnostics = diagnostics;
  }
}

function labelFor<T extends string | number>(options: { id: T; label: string }[], id: T): string {
  return options.find((o) => o.id === id)?.label ?? String(id);
}

function formatTimelineRange(startSec: number, endSec: number): string {
  return `${startSec.toFixed(2)}s → ${endSec.toFixed(2)}s`;
}

function Chevron({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden
    >
      <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CinematicTimelineSection({ plan, lengthSec }: { plan: AiEditTimelinePlan; lengthSec: number }) {
  const total = Math.max(lengthSec, 0.001);
  return (
    <section className="overflow-hidden rounded-3xl border border-white/[0.07] bg-gradient-to-b from-zinc-900/50 to-black/60 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] md:p-7">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Timeline</p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight text-white md:text-2xl">Cut rhythm</h2>
        </div>
        <div className="flex gap-2">
          <span className="rounded-full border border-amber-400/20 bg-amber-500/10 px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-amber-100/90">
            Hook
          </span>
          <span className="rounded-full border border-violet-400/20 bg-violet-500/10 px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-violet-100/90">
            Outro
          </span>
        </div>
      </div>

      <div className="mb-8 flex h-14 w-full overflow-hidden rounded-2xl bg-black/60 ring-1 ring-inset ring-white/10">
        {plan.segments.map((seg, i) => {
          const dur = Math.max(0.01, seg.endSec - seg.startSec);
          const flex = dur / total;
          return (
            <div
              key={`${seg.startSec}-${seg.endSec}-${i}`}
              style={{ flex: `${flex} 1 0` }}
              className="min-w-[3px] border-r border-black/60 bg-gradient-to-b from-white/15 via-white/[0.06] to-violet-500/10 last:border-r-0"
              title={`${seg.startSec.toFixed(1)}s–${seg.endSec.toFixed(1)}s`}
            />
          );
        })}
      </div>

      <div className="mb-8 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-amber-400/15 bg-amber-950/20 px-4 py-4">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-amber-200/80">Opening</p>
          <p className="mt-1 font-mono text-[11px] text-zinc-500">
            {formatTimelineRange(plan.hookMarker.startSec, plan.hookMarker.endSec)}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-zinc-200">{plan.hookMarker.note}</p>
        </div>
        <div className="rounded-2xl border border-violet-400/15 bg-violet-950/20 px-4 py-4">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-violet-200/80">Landing</p>
          <p className="mt-1 font-mono text-[11px] text-zinc-500">
            {formatTimelineRange(plan.endingMarker.startSec, plan.endingMarker.endSec)}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-zinc-200">{plan.endingMarker.note}</p>
        </div>
      </div>

      <div className="max-h-[min(420px,52vh)] space-y-2 overflow-y-auto pr-1">
        {plan.segments.map((seg, i) => (
          <div
            key={`${seg.startSec}-${i}`}
            className="rounded-2xl border border-white/[0.06] bg-black/35 px-4 py-3.5 transition hover:border-white/12 hover:bg-black/45"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                {formatTimelineRange(seg.startSec, seg.endSec)}
              </span>
              <span className="text-[10px] font-medium uppercase tracking-wider text-zinc-600">Beat {i + 1}</span>
            </div>
            <p className="mt-2 text-[15px] font-medium leading-snug tracking-tight text-white">{seg.clipPurpose}</p>
            {seg.captionText ? (
              <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-zinc-400">{seg.captionText}</p>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {seg.suggestedCutType ? (
                <span className="rounded-md border border-white/8 bg-white/[0.03] px-2 py-0.5 text-[10px] text-zinc-500">
                  {seg.suggestedCutType}
                </span>
              ) : null}
              {seg.transitionSuggestion ? (
                <span className="rounded-md border border-white/8 bg-white/[0.03] px-2 py-0.5 text-[10px] text-zinc-500">
                  {seg.transitionSuggestion}
                </span>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      <details className="group creatr-details mt-5 rounded-2xl border border-white/[0.06] bg-black/30 px-4 py-3">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-zinc-500 hover:text-zinc-300">
          <span>All columns</span>
          <Chevron className="shrink-0 text-zinc-500 transition group-open:rotate-180" />
        </summary>
        <div className="mt-4 overflow-x-auto rounded-xl border border-white/[0.06]">
          <table className="w-full min-w-[880px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-white/[0.08] text-[10px] uppercase tracking-wider text-zinc-500">
                <th className="sticky left-0 z-[1] bg-zinc-950/95 px-3 py-3 font-semibold backdrop-blur-sm">#</th>
                <th className="px-3 py-3 font-semibold">Time</th>
                <th className="px-3 py-3 font-semibold">Purpose</th>
                <th className="px-3 py-3 font-semibold">Cut</th>
                <th className="px-3 py-3 font-semibold">Caption</th>
                <th className="px-3 py-3 font-semibold">Pacing</th>
                <th className="px-3 py-3 font-semibold">Sound</th>
                <th className="px-3 py-3 font-semibold">Transition</th>
              </tr>
            </thead>
            <tbody>
              {plan.segments.map((seg, i) => (
                <tr
                  key={`${seg.startSec}-${seg.endSec}-${i}`}
                  className="border-b border-white/[0.05] align-top text-zinc-200 last:border-b-0"
                >
                  <td className="sticky left-0 z-[1] bg-black/90 px-3 py-3 font-mono text-xs text-zinc-400 backdrop-blur-sm">
                    {i + 1}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-zinc-300">
                    {formatTimelineRange(seg.startSec, seg.endSec)}
                  </td>
                  <td className="max-w-[200px] px-3 py-3">{seg.clipPurpose}</td>
                  <td className="max-w-[140px] px-3 py-3 text-zinc-300">{seg.suggestedCutType}</td>
                  <td className="max-w-[220px] px-3 py-3">{seg.captionText}</td>
                  <td className="max-w-[160px] px-3 py-3 text-zinc-400">{seg.pacingInstruction}</td>
                  <td className="max-w-[180px] px-3 py-3 text-zinc-400">{seg.soundMusicInstruction}</td>
                  <td className="max-w-[140px] px-3 py-3 text-zinc-400">{seg.transitionSuggestion}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

type PreviewRenderModeId = "safe" | "ai_timeline" | "experimental";

function readStoredPreviewRenderMode(): PreviewRenderModeId {
  if (typeof window === "undefined") return "safe";
  try {
    const v = sessionStorage.getItem(STORAGE_PREVIEW_RENDER_MODE);
    if (v === "ai_timeline" || v === "experimental") return v;
  } catch {
    /* ignore */
  }
  return "safe";
}

const RENDER_STAGE_LABELS: Record<string, string> = {
  preparing_video: "Preparing video",
  converting_mp4: "Converting to MP4",
  adding_captions: "Adding captions",
  uploading_export: "Uploading export",
  complete: "Complete",
  preparing_clips: "Preparing clips",
  trimming: "Trimming",
  applying_transitions: "Applying transitions",
  applying_captions: "Applying captions",
  exporting: "Exporting",
  uploading: "Uploading final render",
  done: "Complete",
};

function fileNameFromStoragePath(objectPath: string): string {
  const parts = objectPath.split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1]! : "creatr-render.mp4";
}

async function downloadVideoBlob(url: string, filename: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

type RenderHistoryEntry = {
  path: string;
  updatedAt: string | null;
  signedUrl: string | null;
  signError: string | null;
};

type ExportPreset = { id: string; title: string; spec: string; badge: string };

function exportPresetsFor(platform: BriefPlatform): ExportPreset[] {
  const vertical: ExportPreset[] = [
    {
      id: "v-master",
      title: "Vertical master",
      spec: "1080×1920 · H.264 · AAC · 30fps",
      badge: "Primary",
    },
    {
      id: "v-draft",
      title: "Social draft",
      spec: "720×1280 · H.264 · faster encode",
      badge: "Share",
    },
    {
      id: "v-captions",
      title: "Burned-in captions",
      spec: "1080×1920 · safe margins · SRT embedded",
      badge: "Accessibility",
    },
  ];

  if (platform === "youtube_shorts") {
    return [
      { ...vertical[0], badge: "Shorts primary" },
      {
        id: "ys-4k",
        title: "Shorts 4K ladder",
        spec: "2160×3840 · HEVC optional",
        badge: "Archive",
      },
      vertical[2],
    ];
  }
  if (platform === "instagram_reels") {
    return [
      { ...vertical[0], title: "Reels master", badge: "IG optimized" },
      {
        id: "ig-square",
        title: "Feed square",
        spec: "1080×1080 · center crop from vertical",
        badge: "Cross-post",
      },
      vertical[2],
    ];
  }
  return [
    { ...vertical[0], title: "TikTok master", badge: "For You ready" },
    {
      id: "tt-fast",
      title: "Fast preview",
      spec: "720×1280 · lighter bitrate",
      badge: "Review",
    },
    vertical[2],
  ];
}

const DIRECTOR_PLAN_SECTIONS: { key: keyof AiDirectorPlan; title: string }[] = [
  { key: "hookFirstSeconds", title: "Hook (first 1–3 seconds)" },
  { key: "storyStructure", title: "Story structure" },
  { key: "suggestedSceneOrder", title: "Suggested scene order" },
  { key: "pacingNotes", title: "Pacing notes" },
  { key: "captionStyle", title: "Caption style" },
  { key: "suggestedCuts", title: "Suggested cuts" },
  { key: "soundMusicDirection", title: "Sound & music direction" },
  { key: "platformRetentionTips", title: "Platform retention tips" },
  { key: "finalCtaOrEnding", title: "Final CTA or ending" },
];

const STORYTELLING_BREAKDOWN_LABELS: Record<AiDirectorStorytellingKey, string> = {
  storytellingLocation: "Location moment",
  storytellingAction: "Main action",
  storytellingThought: "Inner thought / human tension",
  storytellingEmotionVisible: "Visible emotion (body & action)",
  storytellingDialogue: "Strong dialogue line",
  storytellingZoomMoment: "Best moment to zoom in",
  storytellingRemoveContext: "What context to remove",
  storytellingKeepDetail: "What detail to keep",
  storytellingSuggestedHook: "Suggested hook (strongest beat)",
};

function directorPlanHasStorytellingBreakdown(plan: AiDirectorPlan): boolean {
  return AI_DIRECTOR_STORYTELLING_KEYS.some((k) => {
    const v = plan[k];
    return typeof v === "string" && v.trim().length > 0 && v.trim() !== "—";
  });
}

function buildAppliedStyleSummary(brief: ProjectBrief): string {
  const p = labelFor(PLATFORM_OPTIONS, brief.platform);
  const s = labelFor(STYLE_OPTIONS, brief.style);
  const m = labelFor(MOOD_OPTIONS, brief.mood);
  const l = labelFor(LENGTH_OPTIONS, brief.lengthSec);
  const preset = getEditStylePreset(brief.editStylePreset).label;
  return `Creatr applied a ${s.toLowerCase()} cut with ${m.toLowerCase()} energy, timed for ${p} at ${l}, using the ${preset} edit preset for pacing and captions.`;
}

function PsychologyScoreBars({ scores }: { scores: PreviewAudienceScores }) {
  const rows: { label: string; v: number }[] = [
    { label: "Curiosity", v: scores.curiosity },
    { label: "Emotion", v: scores.emotion },
    { label: "Relatability", v: scores.relatability },
    { label: "Tension", v: scores.tension },
    { label: "Shareability", v: scores.shareability },
    { label: "Hook strength", v: scores.hookStrength },
    { label: "Viral potential", v: scores.viralPotential },
  ];
  return (
    <div className="space-y-2.5">
      {rows.map((r) => (
        <div key={r.label}>
          <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
            <span>{r.label}</span>
            <span className="tabular-nums text-zinc-500">{r.v}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-500/75 to-violet-500/80"
              style={{ width: `${r.v}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function PreviewWorkspace() {
  const supabase = useMemo(() => createClient(), []);
  const [brief, setBrief] = useState<ProjectBrief | null>(null);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [signError, setSignError] = useState<string | null>(null);
  const [exportToast, setExportToast] = useState<string | null>(null);
  const [vttUrl, setVttUrl] = useState<string | null>(null);
  const [directorLoading, setDirectorLoading] = useState(false);
  const [directorError, setDirectorError] = useState<string | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [renderBusy, setRenderBusy] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [renderDiagnostics, setRenderDiagnostics] = useState<RenderFailureDiagnosticsPayload | null>(null);
  const [renderDetailsOpen, setRenderDetailsOpen] = useState(false);
  const [convertBusy, setConvertBusy] = useState(false);
  const [renderStage, setRenderStage] = useState<string | null>(null);
  const [renderDetail, setRenderDetail] = useState<string | null>(null);
  const [includeRenderMusic, setIncludeRenderMusic] = useState(false);
  const [finalRenderSrc, setFinalRenderSrc] = useState<string | null>(null);
  const [finalRenderSignError, setFinalRenderSignError] = useState<string | null>(null);
  const [renderHistory, setRenderHistory] = useState<RenderHistoryEntry[]>([]);
  const [renderHistoryError, setRenderHistoryError] = useState<string | null>(null);
  const [renderHistoryLoading, setRenderHistoryLoading] = useState(false);
  const [creatorControls, setCreatorControls] = useState<CreatorRenderControls>(() => ({
    ...DEFAULT_CREATOR_RENDER_CONTROLS,
  }));
  const [previewRenderMode, setPreviewRenderMode] = useState<PreviewRenderModeId>(() => readStoredPreviewRenderMode());
  const projectId = readActiveProjectId();
  const renderPoll = useProjectRenderPoll(projectId);

  useEffect(() => {
    if (!renderPoll.active && renderPoll.status !== "completed" && renderPoll.status !== "failed") return;
    if (renderPoll.active) {
      setRenderBusy(true);
      setRenderStage(renderPoll.status);
      setRenderDetail(renderPoll.detail);
      setRenderError(null);
      return;
    }
    if (renderPoll.status === "completed") {
      setRenderBusy(false);
      setRenderStage("done");
      setRenderDetail(null);
      if (renderPoll.outputPath) {
        const next = mergeProjectBrief({
          lastRenderStoragePath: renderPoll.outputPath,
          lastRenderBucket: RENDERED_VIDEOS_BUCKET,
          lastRenderGeneratedAt: renderPoll.updatedAt ?? new Date().toISOString(),
        });
        if (next) setBrief(next);
      }
      setExportToast("Export finished. You can download your video below.");
      window.setTimeout(() => setExportToast(null), 5200);
      return;
    }
    if (renderPoll.status === "failed") {
      setRenderBusy(false);
      setRenderStage(null);
      setRenderError(renderPoll.error ?? "Render failed.");
    }
  }, [
    renderPoll.active,
    renderPoll.detail,
    renderPoll.error,
    renderPoll.outputPath,
    renderPoll.status,
    renderPoll.updatedAt,
  ]);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_PREVIEW_RENDER_MODE, previewRenderMode);
    } catch {
      /* ignore */
    }
  }, [previewRenderMode]);

  useEffect(() => {
    const b = readProjectBrief();
    setBrief(b);
    if (!b?.videoStoragePaths.length) {
      setVideoSrc(DEMO_FALLBACK_VIDEO);
      return;
    }
    let cancelled = false;
    const first = b.videoStoragePaths[0];
    void supabase.storage
      .from(VIDEO_BUCKET)
      .createSignedUrl(first, SIGNED_URL_SEC)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !data?.signedUrl) {
          setSignError(error?.message ?? "Could not sign preview URL.");
          setVideoSrc(DEMO_FALLBACK_VIDEO);
          return;
        }
        setVideoSrc(data.signedUrl);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  useEffect(() => {
    if (!brief?.id) return;
    setCreatorControls(mergeCreatorRenderControls(DEFAULT_CREATOR_RENDER_CONTROLS, brief.creatorRenderControls));
  }, [brief?.id, brief?.creatorRenderControls]);

  useEffect(() => {
    if (!brief?.lastRenderStoragePath) {
      setFinalRenderSrc(null);
      setFinalRenderSignError(null);
      return;
    }
    const bucket = brief.lastRenderBucket ?? RENDERED_VIDEOS_BUCKET;
    let cancelled = false;
    void supabase.storage
      .from(bucket)
      .createSignedUrl(brief.lastRenderStoragePath, SIGNED_URL_SEC)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !data?.signedUrl) {
          setFinalRenderSignError(error?.message ?? "Could not sign render URL.");
          setFinalRenderSrc(null);
          return;
        }
        setFinalRenderSignError(null);
        setFinalRenderSrc(data.signedUrl);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, brief?.lastRenderStoragePath, brief?.lastRenderBucket]);

  useEffect(() => {
    let cancelled = false;
    setRenderHistoryLoading(true);
    setRenderHistoryError(null);

    void (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) {
        setRenderHistory([]);
        setRenderHistoryLoading(false);
        return;
      }

      const prefix = `${user.id}/renders`;
      const { data: rows, error: listError } = await supabase.storage.from(RENDERED_VIDEOS_BUCKET).list(prefix, {
        limit: 100,
      });

      if (cancelled) return;
      if (listError) {
        setRenderHistoryError(listError.message);
        setRenderHistory([]);
        setRenderHistoryLoading(false);
        return;
      }

      const mp4s = (rows ?? [])
        .filter((r) => r.name && /\.mp4$/i.test(r.name))
        .sort((a, b) => {
          const ta = new Date(a.updated_at ?? a.created_at ?? 0).getTime();
          const tb = new Date(b.updated_at ?? b.created_at ?? 0).getTime();
          return tb - ta;
        })
        .slice(0, 3);

      const entries: RenderHistoryEntry[] = [];
      for (const row of mp4s) {
        const fullPath = `${prefix}/${row.name}`;
        const updatedAt = row.updated_at ?? row.created_at ?? null;
        const { data: signed, error: signErr } = await supabase.storage
          .from(RENDERED_VIDEOS_BUCKET)
          .createSignedUrl(fullPath, SIGNED_URL_SEC);
        if (cancelled) return;
        entries.push({
          path: fullPath,
          updatedAt,
          signedUrl: signErr ? null : signed?.signedUrl ?? null,
          signError: signErr?.message ?? null,
        });
      }
      setRenderHistory(entries);
      setRenderHistoryLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [supabase, brief?.lastRenderGeneratedAt]);

  useEffect(() => {
    if (!brief?.transcriptSegments?.length) {
      setVttUrl(null);
      return;
    }
    const body = segmentsToWebVtt(brief.transcriptSegments);
    const blob = new Blob([body], { type: "text/vtt" });
    const url = URL.createObjectURL(blob);
    setVttUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [brief?.transcriptSegments]);

  const onExportMock = useCallback((label: string) => {
    setExportToast(`${label} — export queued (mock). No file is generated yet.`);
    window.setTimeout(() => setExportToast(null), 4200);
  }, []);

  const generateVideoAnalysis = useCallback(async () => {
    if (!brief?.videoStoragePaths?.length) return;
    const storagePath = brief.videoStoragePaths[0];
    setAnalysisLoading(true);
    setAnalysisError(null);
    try {
      const res = await fetch("/api/analyze-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storagePath,
          editingPrompt: brief.editingPrompt,
          editStylePreset: brief.editStylePreset,
          style: brief.style,
          transcript: brief.transcript ?? null,
          transcriptSegments: brief.transcriptSegments ?? null,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        analysis?: VideoAnalysis;
        model?: string;
        generatedAt?: string;
        frameCount?: number;
        sourcePath?: string;
      };
      if (!res.ok || !data.ok || !data.analysis) {
        throw new Error(data.error ?? `Request failed (${res.status})`);
      }
      const next = mergeProjectBrief({
        videoAnalysis: data.analysis,
        videoAnalysisGeneratedAt: data.generatedAt ?? new Date().toISOString(),
        videoAnalysisModel: data.model ?? null,
        videoAnalysisSourcePath: data.sourcePath ?? storagePath,
        videoAnalysisFrameCount: typeof data.frameCount === "number" ? data.frameCount : null,
      });
      if (next) setBrief(next);
    } catch (e) {
      setAnalysisError(e instanceof Error ? e.message : "Video analysis failed.");
    } finally {
      setAnalysisLoading(false);
    }
  }, [brief]);

  const generateDirectorPlan = useCallback(async () => {
    if (!brief) return;
    setDirectorLoading(true);
    setDirectorError(null);
    try {
      const res = await fetch("/api/director-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          editingPrompt: brief.editingPrompt,
          editStylePreset: brief.editStylePreset,
          platform: brief.platform,
          style: brief.style,
          mood: brief.mood,
          lengthSec: brief.lengthSec,
          transcript: brief.transcript ?? null,
          transcriptSegments: brief.transcriptSegments ?? null,
          videoAnalysis: brief.videoAnalysis ?? null,
          audioLibraryMusicId: brief.audioLibraryMusicId ?? null,
          audioLibrarySfxIds: brief.audioLibrarySfxIds ?? [],
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        plan?: AiDirectorPlan;
        model?: string;
        generatedAt?: string;
      };
      if (!res.ok || !data.ok || !data.plan) {
        throw new Error(data.error ?? `Request failed (${res.status})`);
      }
      const next = mergeProjectBrief({
        aiDirectorPlan: data.plan,
        aiDirectorPlanGeneratedAt: data.generatedAt ?? new Date().toISOString(),
        aiDirectorPlanModel: data.model ?? null,
      });
      if (next) setBrief(next);
    } catch (e) {
      setDirectorError(e instanceof Error ? e.message : "Could not generate AI Director Plan.");
    } finally {
      setDirectorLoading(false);
    }
  }, [brief]);

  const generateEditTimeline = useCallback(async () => {
    if (!brief) return;
    setTimelineLoading(true);
    setTimelineError(null);
    try {
      const res = await fetch("/api/edit-timeline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          editingPrompt: brief.editingPrompt,
          editStylePreset: brief.editStylePreset,
          platform: brief.platform,
          style: brief.style,
          mood: brief.mood,
          lengthSec: brief.lengthSec,
          transcript: brief.transcript ?? null,
          transcriptSegments: brief.transcriptSegments ?? null,
          videoAnalysis: brief.videoAnalysis ?? null,
          aiDirectorPlan: brief.aiDirectorPlan ?? null,
          audioLibraryMusicId: brief.audioLibraryMusicId ?? null,
          audioLibrarySfxIds: brief.audioLibrarySfxIds ?? [],
          selectedHookLine: brief.selectedHookLine ?? null,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        timeline?: AiEditTimelinePlan;
        model?: string;
        generatedAt?: string;
      };
      if (!res.ok || !data.ok || !data.timeline) {
        throw new Error(data.error ?? `Request failed (${res.status})`);
      }
      const next = mergeProjectBrief({
        aiEditTimelinePlan: data.timeline,
        aiEditTimelineGeneratedAt: data.generatedAt ?? new Date().toISOString(),
        aiEditTimelineModel: data.model ?? null,
      });
      if (next) setBrief(next);
    } catch (e) {
      setTimelineError(e instanceof Error ? e.message : "Could not generate AI Edit Timeline.");
    } finally {
      setTimelineLoading(false);
    }
  }, [brief]);

  const startTimelineRender = useCallback(async () => {
    if (!brief?.videoStoragePaths[0]) return;
    if (previewRenderMode !== "safe" && !brief.aiEditTimelinePlan) return;
    setRenderBusy(true);
    setRenderError(null);
    setRenderDiagnostics(null);
    setRenderDetailsOpen(false);
    setRenderStage(previewRenderMode === "safe" ? "preparing_video" : "preparing_clips");
    setRenderDetail(null);
    try {
      const proxyKey = brief.videoStoragePaths[0];
      const userIdFromPath = proxyKey.split("/").filter(Boolean)[0] ?? "";
      const safePlan =
        previewRenderMode === "safe" && userIdFromPath
          ? resolveSafeRenderSourcePlan(brief, userIdFromPath)
          : null;
      const safePaths = safePlan ? resolveSafeRenderPrimaryFallback(safePlan) : null;
      const primaryPath = safePaths?.primaryStoragePath ?? (brief.videoRenderConvertedPath?.trim() || proxyKey).trim();
      const fallbackPath =
        safePaths?.fallbackStoragePath ??
        (typeof brief.videoOriginalByProxyPath?.[proxyKey] === "string"
          ? brief.videoOriginalByProxyPath[proxyKey]
          : undefined);
      const clientProxyHint =
        safePaths?.clientProxyPathHint ?? (primaryPath !== proxyKey ? proxyKey : undefined);

      const activeProjectId = readActiveProjectId();
      const useDetached = Boolean(activeProjectId);

      const commonBody: Record<string, unknown> = {
        storagePath: primaryPath,
        lengthSec: brief.lengthSec,
        editStylePreset: brief.editStylePreset,
        renderMode: previewRenderMode,
        transcriptSegments: brief.transcriptSegments ?? null,
        ...(activeProjectId ? { projectId: activeProjectId, detach: useDetached } : {}),
        ...(typeof fallbackPath === "string" && fallbackPath.length > 0
          ? { fallbackStoragePath: fallbackPath }
          : {}),
        ...(clientProxyHint ? { clientProxyPathHint: clientProxyHint } : {}),
      };

      const body =
        previewRenderMode === "safe"
          ? commonBody
          : {
              ...commonBody,
              timeline: brief.aiEditTimelinePlan,
              includePlaceholderMusic: includeRenderMusic,
              audioLibraryMusicId: brief.audioLibraryMusicId ?? null,
              audioLibrarySfxIds: brief.audioLibrarySfxIds ?? [],
              editingPrompt: brief.editingPrompt,
              aiDirectorPlan: brief.aiDirectorPlan ?? null,
              videoAnalysis: brief.videoAnalysis ?? null,
              selectedHookLine: brief.selectedHookLine ?? null,
              creatorRenderControls: creatorControls,
            };

      const res = await fetch("/api/render/timeline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (useDetached && res.status === 202) {
        trackBackgroundRender(activeProjectId!);
        setRenderStage("queued");
        setRenderDetail("Export running in the background — you can browse other pages.");
        return;
      }

      const ct = res.headers.get("content-type") ?? "";
      if (!res.ok || !ct.includes("text/event-stream") || !res.body) {
        let msg = `Request failed (${res.status})`;
        const text = await res.text().catch(() => "");
        try {
          const j = JSON.parse(text) as { error?: string };
          if (typeof j.error === "string") msg = j.error;
        } catch {
          if (text.trim()) msg = text.slice(0, 240);
        }
        throw new Error(msg);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let sawComplete = false;
      const flushBlock = (block: string) => {
        const line = block.split("\n").find((l) => l.startsWith("data:"));
        if (!line) return;
        const payload = line.replace(/^data:\s*/, "").trim();
        if (!payload) return;
        const data = JSON.parse(payload) as
          | { type: "progress"; stage?: string; detail?: string }
          | { type: "complete"; storagePath: string; bucket: string; generatedAt: string }
          | {
              type: "error";
              message?: string;
              diagnostics?: RenderFailureDiagnosticsPayload;
            };
        if (data.type === "progress" && typeof data.stage === "string") {
          setRenderStage(data.stage);
          setRenderDetail(typeof data.detail === "string" ? data.detail : null);
        } else if (data.type === "complete") {
          sawComplete = true;
          const next = mergeProjectBrief({
            lastRenderStoragePath: data.storagePath,
            lastRenderBucket: data.bucket,
            lastRenderGeneratedAt: data.generatedAt,
          });
          if (next) setBrief(next);
          setRenderStage("done");
          setRenderDetail(null);
          setRenderDiagnostics(null);
          setRenderDetailsOpen(false);
          setRenderError(null);
          setExportToast("Export finished. You can download your video below.");
          window.setTimeout(() => setExportToast(null), 5200);
        } else if (data.type === "error") {
          const msg = typeof data.message === "string" ? data.message : "Render failed.";
          const rawDiag = data.diagnostics;
          let diagnostics: RenderFailureDiagnosticsPayload | null = null;
          if (rawDiag && typeof rawDiag === "object" && Array.isArray((rawDiag as { attempts?: unknown }).attempts)) {
            const attempts = (rawDiag as { attempts: RenderFailureAttemptDiagnostics[] }).attempts;
            const sess = (rawDiag as { session?: unknown }).session;
            const session: RenderSessionDiagnostics | undefined =
              sess &&
              typeof sess === "object" &&
              typeof (sess as RenderSessionDiagnostics).primaryStoragePath === "string"
                ? (sess as RenderSessionDiagnostics)
                : undefined;
            const suggestedFix =
              typeof (rawDiag as { suggestedFix?: unknown }).suggestedFix === "string"
                ? (rawDiag as { suggestedFix: string }).suggestedFix
                : buildSuggestedFix(attempts, session ?? null);
            diagnostics = { attempts, suggestedFix, ...(session ? { session } : {}) };
          }
          throw new RenderStreamError(msg, diagnostics);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          let sep: number;
          while ((sep = buffer.indexOf("\n\n")) >= 0) {
            const chunk = buffer.slice(0, sep).replace(/\r/g, "");
            buffer = buffer.slice(sep + 2);
            flushBlock(chunk);
          }
        }
        if (done) break;
      }
      if (buffer.trim()) {
        flushBlock(buffer.replace(/\r/g, ""));
      }
      if (!sawComplete) {
        throw new Error("Render stream ended before completion.");
      }
    } catch (e) {
      if (e instanceof RenderStreamError) {
        setRenderError(e.message);
        setRenderDiagnostics(e.diagnostics);
      } else {
        setRenderError(e instanceof Error ? e.message : "Render failed.");
        setRenderDiagnostics(null);
      }
      setRenderDetailsOpen(false);
      setRenderStage(null);
    } finally {
      setRenderBusy(false);
      setRenderDetail(null);
    }
  }, [brief, includeRenderMusic, creatorControls, previewRenderMode]);

  const runConvertForRender = useCallback(async () => {
    const proxyKey = brief?.videoStoragePaths[0];
    if (!proxyKey) return;
    const storagePath = (brief?.videoRenderConvertedPath?.trim() || proxyKey).trim();
    setConvertBusy(true);
    try {
      const res = await fetch("/api/video/convert-for-render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storagePath }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; storagePath?: string };
      if (!res.ok || !data.ok || typeof data.storagePath !== "string") {
        throw new Error(data.error ?? `Convert failed (${res.status})`);
      }
      const next = mergeProjectBrief({ videoRenderConvertedPath: data.storagePath });
      if (next) setBrief(next);
      setRenderError(null);
      setRenderDiagnostics(null);
      setRenderDetailsOpen(false);
    } catch (e) {
      setRenderError(e instanceof Error ? e.message : "Convert failed.");
    } finally {
      setConvertBusy(false);
    }
  }, [brief]);

  const downloadBriefRender = useCallback(async () => {
    if (!finalRenderSrc || !brief?.lastRenderStoragePath) return;
    try {
      await downloadVideoBlob(finalRenderSrc, fileNameFromStoragePath(brief.lastRenderStoragePath));
      markMvpDownloadComplete();
      setExportToast("Download started.");
      window.setTimeout(() => setExportToast(null), 4000);
    } catch (e) {
      setExportToast(e instanceof Error ? e.message : "Download failed.");
      window.setTimeout(() => setExportToast(null), 5200);
    }
  }, [finalRenderSrc, brief?.lastRenderStoragePath]);

  const downloadHistoryEntry = useCallback(async (entry: RenderHistoryEntry) => {
    if (!entry.signedUrl) return;
    try {
      await downloadVideoBlob(entry.signedUrl, fileNameFromStoragePath(entry.path));
      markMvpDownloadComplete();
      setExportToast("Download started.");
      window.setTimeout(() => setExportToast(null), 4000);
    } catch (e) {
      setExportToast(e instanceof Error ? e.message : "Download failed.");
      window.setTimeout(() => setExportToast(null), 5200);
    }
  }, []);

  const presets = brief ? exportPresetsFor(brief.platform) : [];

  const audienceScores = useMemo(() => {
    const psych = brief?.videoAnalysis?.psychology;
    return psych ? previewAudienceScoresFromPsychology(psych) : null;
  }, [brief]);

  const hookOptionLines = useMemo(
    () => (brief ? collectHookOptionLines({ videoAnalysis: brief.videoAnalysis, aiDirectorPlan: brief.aiDirectorPlan }) : []),
    [brief],
  );

  const renderPrimaryPathForUi = useMemo(() => {
    if (!brief?.videoStoragePaths[0]) return "";
    return (brief.videoRenderConvertedPath?.trim() || brief.videoStoragePaths[0]).trim();
  }, [brief?.videoStoragePaths, brief?.videoRenderConvertedPath]);

  const renderFallbackPathForUi = useMemo(() => {
    const proxy = brief?.videoStoragePaths[0];
    if (!proxy || !brief?.videoOriginalByProxyPath) return "";
    const f = brief.videoOriginalByProxyPath[proxy];
    return typeof f === "string" ? f : "";
  }, [brief?.videoStoragePaths, brief?.videoOriginalByProxyPath]);

  const mayNotRenderHint = useMemo(() => {
    if (!brief?.videoStoragePaths[0] || brief.videoRenderConvertedPath) return false;
    return /\.(webm|mkv)$/i.test(brief.videoStoragePaths[0]);
  }, [brief?.videoStoragePaths, brief?.videoRenderConvertedPath]);

  if (!brief) {
    return (
      <div className="page-shell mx-auto flex max-w-md flex-col items-center justify-center space-y-6 py-24 text-center">
        <p className="text-lg font-medium text-zinc-200">No project yet</p>
        <p className="text-sm text-zinc-500">Upload a clip and run through the prompt flow first.</p>
        <Link href="/upload" className="btn-primary px-8 py-3 text-sm">
          Start
        </Link>
      </div>
    );
  }

  const presetDef = getEditStylePreset(brief.editStylePreset);

  return (
    <div className="page-shell mx-auto max-w-6xl space-y-8 pb-24">
      {exportToast ? (
        <div
          className="rounded-2xl border border-emerald-500/25 bg-emerald-950/35 px-4 py-3 text-sm text-emerald-100"
          role="status"
        >
          {exportToast}
        </div>
      ) : null}

      <header className="flex flex-col gap-5 border-b border-white/[0.06] pb-8 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">Preview</h1>
          <p className="mt-1 max-w-sm text-sm text-zinc-500">Safe export by default — download when ready.</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          <Link
            href="/mvp"
            className="shrink-0 rounded-2xl border border-white/12 bg-white/[0.05] px-4 py-2.5 text-center text-xs font-medium text-zinc-200 transition hover:border-white/20 hover:bg-white/[0.08]"
          >
            MVP checklist
          </Link>
          <div className="shrink-0 sm:w-44">
            <StartNewProjectButton />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/25 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-50">
            {presetDef.label}
          </span>
          {mayNotRenderHint ? (
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-100/95"
              title="Creatr’s editor upload is often a WebM proxy. Server render is most reliable on MP4 H.264/AAC — use Convert if a render fails."
            >
              May not render
            </span>
          ) : null}
          <span className="rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-300">
            {labelFor(PLATFORM_OPTIONS, brief.platform)}
          </span>
          <span className="rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-300">
            {labelFor(LENGTH_OPTIONS, brief.lengthSec)}
          </span>
          <span className="rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-400">
            {labelFor(STYLE_OPTIONS, brief.style)} · {labelFor(MOOD_OPTIONS, brief.mood)}
          </span>
        </div>
      </header>

      <VideoAgentPanel
        brief={brief}
        includePlaceholderMusic={includeRenderMusic || Boolean(brief.audioLibraryMusicId)}
        onWorkflowPatch={(patch) => {
          const next = mergeProjectBrief(patch);
          if (next) setBrief(next);
        }}
      />

      {audienceScores || hookOptionLines.length > 0 ? (
        <section className="overflow-hidden rounded-3xl border border-white/[0.08] bg-gradient-to-b from-zinc-900/40 to-black/50 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] md:p-7">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Audience read</p>
              <h2 className="mt-1 text-lg font-semibold tracking-tight text-white md:text-xl">Hook & energy</h2>
            </div>
            <p className="max-w-md text-[11px] leading-relaxed text-zinc-500">
              Heuristic scores from your transcript and analysis — not a guarantee of performance.
            </p>
          </div>
          <div className="grid gap-8 md:grid-cols-2 md:gap-10">
            {audienceScores ? (
              <div>
                <p className="mb-3 text-xs font-medium text-zinc-400">Viral psychology preview</p>
                <PsychologyScoreBars scores={audienceScores} />
              </div>
            ) : null}
            {hookOptionLines.length > 0 ? (
              <div>
                <p className="mb-3 text-xs font-medium text-zinc-400">Hook line</p>
                <p className="mb-3 text-[11px] text-zinc-500">Pick one before generating the edit timeline — it steers the first caption and render.</p>
                <div className="space-y-2">
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/[0.07] bg-black/30 px-3 py-2.5 transition hover:border-white/12">
                    <input
                      type="radio"
                      name="creatr-hook-pick"
                      className="mt-0.5"
                      checked={!brief.selectedHookLine}
                      onChange={() => {
                        const next = mergeProjectBrief({ selectedHookLine: null });
                        if (next) setBrief(next);
                      }}
                    />
                    <span className="text-sm text-zinc-300">Auto (Creatr picks from analysis)</span>
                  </label>
                  {hookOptionLines.map((line) => (
                    <label
                      key={line}
                      className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/[0.07] bg-black/30 px-3 py-2.5 transition hover:border-white/12"
                    >
                      <input
                        type="radio"
                        name="creatr-hook-pick"
                        className="mt-0.5 shrink-0"
                        checked={brief.selectedHookLine === line}
                        onChange={() => {
                          const next = mergeProjectBrief({ selectedHookLine: line });
                          if (next) setBrief(next);
                        }}
                      />
                      <span className="text-sm leading-snug text-zinc-200">{line}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="overflow-hidden rounded-[28px] border border-white/[0.09] bg-zinc-950/45 shadow-[0_40px_120px_-52px_rgba(0,0,0,0.92)] backdrop-blur-2xl">
        <div className="grid gap-0 lg:grid-cols-2 lg:divide-x lg:divide-white/[0.06]">
          <div className="flex flex-col p-5 md:p-8">
            <div className="mb-4 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Source</span>
              <div className="flex items-center gap-2">
                {signError ? (
                  <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-[10px] font-medium text-amber-200/95">
                    Demo clip
                  </span>
                ) : null}
                {brief.transcript ? (
                  <span className="rounded-full border border-cyan-400/20 bg-cyan-500/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-cyan-100/90">
                    Captions
                  </span>
                ) : null}
              </div>
            </div>
            <div className="relative mx-auto w-full max-w-[min(100%,400px)]">
              <div className="relative overflow-hidden rounded-2xl bg-black shadow-[0_32px_90px_-36px_rgba(0,0,0,0.95)] ring-1 ring-inset ring-white/10">
                <div className="aspect-[9/16] w-full max-h-[min(70vh,620px)]">
                  {videoSrc ? (
                    <video
                      key={`${videoSrc}-${vttUrl ?? "novtt"}`}
                      className="h-full w-full object-cover"
                      src={videoSrc}
                      controls
                      playsInline
                      preload="metadata"
                    >
                      {vttUrl ? (
                        <track
                          kind="captions"
                          srcLang={brief.transcriptLanguage ?? "en"}
                          label="Captions"
                          src={vttUrl}
                          default
                        />
                      ) : null}
                    </video>
                  ) : (
                    <div className="flex h-full items-center justify-center text-sm text-zinc-600">Loading…</div>
                  )}
                </div>
              </div>
            </div>
            {brief.transcriptError ? (
              <p className="mt-4 text-center text-xs text-rose-300/95" role="alert">
                {brief.transcriptError}
              </p>
            ) : null}
            {!brief.transcriptError && brief.transcript ? (
              <p className="mt-3 text-center text-[11px] text-zinc-600">Enable CC in the player to read along.</p>
            ) : null}
          </div>

          <div className="flex flex-col bg-gradient-to-b from-black/30 to-black/50 p-5 md:p-8">
            <div className="mb-4 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Export</span>
            </div>
            {finalRenderSrc && brief.lastRenderStoragePath && videoSrc ? (
              <div className="flex flex-1 flex-col">
                <p className="mb-3 text-center text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-500">
                  Before / after
                </p>
                <div className="grid flex-1 grid-cols-2 gap-3">
                  <div className="flex min-h-0 flex-col">
                    <p className="mb-2 text-center text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                      Original
                    </p>
                    <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl bg-black ring-1 ring-inset ring-white/10">
                      <div className="aspect-[9/16] w-full max-h-[min(52vh,480px)]">
                        <video
                          key={`orig-${videoSrc}`}
                          className="h-full w-full object-cover"
                          src={videoSrc}
                          controls
                          playsInline
                          preload="metadata"
                        />
                      </div>
                    </div>
                  </div>
                  <div className="flex min-h-0 flex-col">
                    <p className="mb-2 text-center text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                      Creatr cut
                    </p>
                    <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl bg-black ring-1 ring-inset ring-white/10">
                      <div className="aspect-[9/16] w-full max-h-[min(52vh,480px)]">
                        <video
                          key={finalRenderSrc}
                          className="h-full w-full object-contain"
                          src={finalRenderSrc}
                          controls
                          playsInline
                          preload="metadata"
                        />
                      </div>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void downloadBriefRender()}
                  className="mt-6 w-full rounded-2xl bg-white py-3.5 text-sm font-semibold text-zinc-950 shadow-[0_12px_40px_-12px_rgba(255,255,255,0.35)] transition hover:brightness-105"
                >
                  Download video
                </button>
              </div>
            ) : finalRenderSrc && brief.lastRenderStoragePath ? (
              <div className="flex flex-1 flex-col">
                <div className="relative mx-auto w-full max-w-[min(100%,400px)] flex-1">
                  <div className="overflow-hidden rounded-2xl bg-black ring-1 ring-inset ring-white/10">
                    <div className="aspect-[9/16] w-full max-h-[min(70vh,620px)]">
                      <video
                        key={finalRenderSrc}
                        className="h-full w-full object-contain"
                        src={finalRenderSrc}
                        controls
                        playsInline
                        preload="metadata"
                      />
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void downloadBriefRender()}
                  className="mt-6 w-full rounded-2xl bg-white py-3.5 text-sm font-semibold text-zinc-950 shadow-[0_12px_40px_-12px_rgba(255,255,255,0.35)] transition hover:brightness-105"
                >
                  Download video
                </button>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-black/25 px-6 py-20 text-center">
                <p className="text-sm text-zinc-500">Your rendered cut appears here.</p>
                <p className="mt-2 text-xs text-zinc-600">
                  {previewRenderMode === "safe"
                    ? "Safe Render exports the first part of your clip — no AI timeline required."
                    : "Build a timeline, then render."}
                </p>
              </div>
            )}

            <div className="mt-8 space-y-4 border-t border-white/[0.06] pt-6">
              <p className="text-[11px] font-medium text-zinc-500">Export</p>
              <div className="space-y-3 rounded-2xl border border-white/[0.07] bg-black/25 p-4">
                <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/[0.06] bg-black/30 px-3 py-2.5">
                  <input
                    type="radio"
                    name="creatr-render-mode"
                    checked={previewRenderMode === "safe"}
                    disabled={renderBusy}
                    onChange={() => setPreviewRenderMode("safe")}
                    className="h-4 w-4 border-white/25 bg-black/50 text-cyan-500"
                  />
                  <div>
                    <span className="text-sm font-medium text-zinc-100">Safe Render</span>
                    <p className="mt-0.5 text-[11px] text-zinc-500">Recommended for demos — first 15–60s, vertical MP4.</p>
                  </div>
                </label>

                <details className="group rounded-xl border border-white/[0.06] bg-black/20 open:border-white/12">
                  <summary className="cursor-pointer list-none px-3 py-2.5 text-sm font-medium text-zinc-300 marker:hidden [&::-webkit-details-marker]:hidden">
                    <span className="flex items-center justify-between gap-2">
                      Advanced
                      <span className="text-[10px] font-normal uppercase tracking-wider text-zinc-600">AI timeline</span>
                    </span>
                  </summary>
                  <div className="space-y-3 border-t border-white/[0.06] px-3 pb-3 pt-3">
                    <label className="flex cursor-pointer items-center gap-3">
                      <input
                        type="radio"
                        name="creatr-render-mode"
                        checked={previewRenderMode === "ai_timeline"}
                        disabled={renderBusy}
                        onChange={() => setPreviewRenderMode("ai_timeline")}
                        className="h-4 w-4 border-white/25 bg-black/50 text-cyan-500"
                      />
                      <span className="text-sm text-zinc-200">AI Timeline Render</span>
                    </label>
                    <p className="text-[11px] leading-relaxed text-zinc-500">
                      Needs an AI Edit Timeline. Uses cuts, transitions, and optional music from your project.
                    </p>
                    <label className="flex cursor-pointer items-start gap-3 text-sm text-zinc-400">
                      <input
                        type="checkbox"
                        checked={includeRenderMusic}
                        disabled={renderBusy}
                        onChange={(ev) => setIncludeRenderMusic(ev.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-white/20 bg-black/50"
                      />
                      <span>Soft music bed (AI timeline only)</span>
                    </label>
                  </div>
                </details>

                <details className="group rounded-xl border border-white/[0.06] bg-black/20 open:border-white/12">
                  <summary className="cursor-pointer list-none px-3 py-2.5 text-sm font-medium text-zinc-300 marker:hidden [&::-webkit-details-marker]:hidden">
                    <span className="flex items-center justify-between gap-2">
                      Labs
                      <span className="text-[10px] font-normal uppercase tracking-wider text-zinc-600">Experimental</span>
                    </span>
                  </summary>
                  <div className="space-y-2 border-t border-white/[0.06] px-3 pb-3 pt-3">
                    <label className="flex cursor-pointer items-center gap-3">
                      <input
                        type="radio"
                        name="creatr-render-mode"
                        checked={previewRenderMode === "experimental"}
                        disabled={renderBusy}
                        onChange={() => setPreviewRenderMode("experimental")}
                        className="h-4 w-4 border-white/25 bg-black/50 text-cyan-500"
                      />
                      <span className="text-sm text-zinc-200">Experimental Render</span>
                    </label>
                    <p className="text-[11px] text-zinc-500">Same timeline engine as AI Timeline; for testing only.</p>
                  </div>
                </details>
              </div>

              <button
                type="button"
                disabled={
                  renderBusy ||
                  !brief.videoStoragePaths.length ||
                  timelineLoading ||
                  (previewRenderMode !== "safe" && !brief.aiEditTimelinePlan)
                }
                onClick={() => void startTimelineRender()}
                className="w-full rounded-2xl border border-white/12 bg-white/[0.07] py-3.5 text-sm font-semibold text-white transition hover:bg-white/[0.11] disabled:opacity-40"
              >
                {renderBusy
                  ? "Working on your export…"
                  : previewRenderMode === "safe"
                    ? "Run Safe Render"
                    : "Render from timeline"}
              </button>
              {brief.aiEditTimelinePlan && previewRenderMode !== "safe" ? (
                <p className="text-center text-[11px] leading-snug text-zinc-600">Uses your AI Edit Timeline.</p>
              ) : null}
              <p className="text-center text-[10px] leading-snug text-zinc-600">
                Short MP4 clips (H.264 + AAC) are the most reliable for uploads.
              </p>
              {renderError ? (
                <p className="text-center text-sm text-rose-200" role="alert">
                  {renderError}
                </p>
              ) : null}
              {renderError && !renderDiagnostics ? (
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={convertBusy || renderBusy || !brief.videoStoragePaths[0]}
                    onClick={() => void runConvertForRender()}
                    className="w-full rounded-xl bg-white py-2.5 text-sm font-semibold text-zinc-950 transition hover:brightness-105 disabled:opacity-40"
                  >
                    {convertBusy ? "Converting…" : "Convert to render-safe MP4"}
                  </button>
                </div>
              ) : null}
              {renderDiagnostics && renderDiagnostics.attempts.length > 0 && !renderDetailsOpen ? (
                <div
                  className="rounded-2xl border border-rose-400/20 bg-rose-950/20 px-4 py-4 text-left text-sm text-zinc-200"
                  role="status"
                >
                  <p className="font-medium text-rose-100/95">Export did not finish</p>
                  <p className="mt-2 text-xs leading-relaxed text-zinc-300">{renderDiagnostics.suggestedFix}</p>
                  <button
                    type="button"
                    className="mt-4 w-full rounded-xl border border-white/15 bg-white/[0.06] py-2.5 text-xs font-semibold text-zinc-100 transition hover:bg-white/10"
                    onClick={() => setRenderDetailsOpen(true)}
                  >
                    Details
                  </button>
                </div>
              ) : null}
              {renderDiagnostics && renderDiagnostics.attempts.length > 0 && renderDetailsOpen ? (
                <div
                  className="rounded-2xl border border-rose-400/20 bg-rose-950/20 px-4 py-4 text-left text-xs text-zinc-300"
                  role="region"
                  aria-label="Render diagnostics"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-rose-200/90">Technical details</p>
                    <button
                      type="button"
                      className="rounded-lg border border-white/12 px-2 py-1 text-[10px] font-medium text-zinc-400 hover:bg-white/[0.06]"
                      onClick={() => setRenderDetailsOpen(false)}
                    >
                      Hide details
                    </button>
                  </div>
                  <dl className="mt-3 space-y-2">
                    <div>
                      <dt className="text-zinc-500">Primary path (client)</dt>
                      <dd className="mt-0.5 break-all font-mono text-[11px] text-zinc-200">{renderPrimaryPathForUi || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-zinc-500">Fallback path (if any)</dt>
                      <dd className="mt-0.5 break-all font-mono text-[11px] text-zinc-200">{renderFallbackPathForUi || "—"}</dd>
                    </div>
                    {brief.videoRenderConvertedPath ? (
                      <div>
                        <dt className="text-zinc-500">Render-safe MP4 override</dt>
                        <dd className="mt-0.5 break-all font-mono text-[11px] text-emerald-200/90">{brief.videoRenderConvertedPath}</dd>
                      </div>
                    ) : null}
                  </dl>
                  {renderDiagnostics.session ? (
                    <div className="mt-4 rounded-xl border border-white/[0.06] bg-black/25 p-3">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Server session</p>
                      <dl className="mt-2 space-y-1.5 text-[11px]">
                        <div>
                          <dt className="text-zinc-600">Primary (API)</dt>
                          <dd className="break-all font-mono text-zinc-300">{renderDiagnostics.session.primaryStoragePath}</dd>
                        </div>
                        {renderDiagnostics.session.fallbackStoragePath ? (
                          <div>
                            <dt className="text-zinc-600">Fallback (API)</dt>
                            <dd className="break-all font-mono text-zinc-300">{renderDiagnostics.session.fallbackStoragePath}</dd>
                          </div>
                        ) : null}
                        {renderDiagnostics.session.clientProxyPathHint ? (
                          <div>
                            <dt className="text-zinc-600">Proxy path hint</dt>
                            <dd className="break-all font-mono text-zinc-300">{renderDiagnostics.session.clientProxyPathHint}</dd>
                          </div>
                        ) : null}
                        {renderDiagnostics.session.renderMode ? (
                          <div>
                            <dt className="text-zinc-600">Render mode</dt>
                            <dd className="text-zinc-300">
                              {renderDiagnostics.session.renderMode === "safe"
                                ? "Safe Render"
                                : renderDiagnostics.session.renderMode === "experimental"
                                  ? "Experimental Render"
                                  : "AI Timeline Render"}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>
                  ) : null}
                  <p className="mt-4 text-[11px] leading-relaxed text-zinc-200">{renderDiagnostics.suggestedFix}</p>
                  <ul className="mt-4 space-y-4 border-t border-white/[0.06] pt-4">
                    {renderDiagnostics.attempts.map((a, i) => (
                      <li key={`${a.storagePath}-${i}`} className="rounded-xl border border-white/[0.06] bg-black/30 p-3">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                          Attempt {i + 1} · {a.role === "proxy" ? "Proxy / primary file" : "Original / fallback file"}
                        </p>
                        <p className="mt-2 break-all font-mono text-[10px] text-zinc-400">{a.storagePath}</p>
                        <dl className="mt-2 grid gap-1.5 text-[11px]">
                          <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                            <dt className="text-zinc-600">Downloaded</dt>
                            <dd className="text-zinc-300">
                              {typeof a.downloadedBytes === "number" ? `${a.downloadedBytes.toLocaleString()} bytes` : "—"}
                            </dd>
                          </div>
                          <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                            <dt className="text-zinc-600">Content-Type</dt>
                            <dd className="text-zinc-300">{a.contentType ?? "—"}</dd>
                          </div>
                          {a.probeStage != null ? (
                            <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                              <dt className="text-zinc-600">Probe stage</dt>
                              <dd className="text-zinc-300">{a.probeStage}</dd>
                            </div>
                          ) : null}
                          {a.parsedDuration != null ? (
                            <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                              <dt className="text-zinc-600">Parsed duration (probe)</dt>
                              <dd className="text-zinc-300">{String(a.parsedDuration)}</dd>
                            </div>
                          ) : null}
                          {a.probeErrorSummary ? (
                            <div>
                              <dt className="text-zinc-600">Probe / demux summary</dt>
                              <dd className="mt-0.5 whitespace-pre-wrap break-words text-zinc-200">{a.probeErrorSummary}</dd>
                            </div>
                          ) : null}
                          {a.pipelineError ? (
                            <div>
                              <dt className="text-zinc-600">Pipeline error</dt>
                              <dd className="mt-0.5 whitespace-pre-wrap break-words text-rose-200/90">{a.pipelineError}</dd>
                            </div>
                          ) : null}
                          {a.advancedRenderErrorSummary ? (
                            <div>
                              <dt className="text-zinc-600">Advanced timeline render</dt>
                              <dd className="mt-0.5 whitespace-pre-wrap break-words text-amber-200/90">{a.advancedRenderErrorSummary}</dd>
                            </div>
                          ) : null}
                          {a.safeRenderErrorSummary ? (
                            <div>
                              <dt className="text-zinc-600">Safe render fallback</dt>
                              <dd className="mt-0.5 whitespace-pre-wrap break-words text-rose-200/85">{a.safeRenderErrorSummary}</dd>
                            </div>
                          ) : null}
                          {a.ffmpegLastCommandSummary ? (
                            <div>
                              <dt className="text-zinc-600">FFmpeg command / error summary</dt>
                              <dd className="mt-0.5 whitespace-pre-wrap break-words font-mono text-[10px] text-zinc-400">{a.ffmpegLastCommandSummary}</dd>
                            </div>
                          ) : null}
                          {a.normalizeArgvSummary ? (
                            <div>
                              <dt className="text-zinc-600">Normalize command</dt>
                              <dd className="mt-0.5 font-mono text-[10px] text-zinc-400">{a.normalizeArgvSummary}</dd>
                            </div>
                          ) : null}
                          {a.normalizeStderrTail ? (
                            <div>
                              <dt className="text-zinc-600">Normalize stderr (tail)</dt>
                              <dd className="mt-1 max-h-32 overflow-y-auto rounded-lg bg-black/50 p-2 font-mono text-[10px] text-zinc-500">{a.normalizeStderrTail}</dd>
                            </div>
                          ) : null}
                          {a.ffprobeInputFormatDuration ? (
                            <div>
                              <dt className="text-zinc-600">ffprobe raw duration</dt>
                              <dd className="text-zinc-300">{a.ffprobeInputFormatDuration}s</dd>
                            </div>
                          ) : null}
                          {a.ffprobeInputStreamsSummary ? (
                            <div>
                              <dt className="text-zinc-600">ffprobe raw streams</dt>
                              <dd className="mt-0.5 break-words text-zinc-400">{a.ffprobeInputStreamsSummary}</dd>
                            </div>
                          ) : null}
                          {a.ffprobeInputJsonTrunc ? (
                            <div>
                              <dt className="text-zinc-600">ffprobe raw JSON (truncated)</dt>
                              <dd className="mt-1 max-h-48 overflow-y-auto rounded-lg bg-black/50 p-2 font-mono text-[9px] leading-snug text-zinc-500">{a.ffprobeInputJsonTrunc}</dd>
                            </div>
                          ) : null}
                          {a.ffprobePreparedFormatDuration ? (
                            <div>
                              <dt className="text-zinc-600">ffprobe prepared duration</dt>
                              <dd className="text-zinc-300">{a.ffprobePreparedFormatDuration}s</dd>
                            </div>
                          ) : null}
                          {a.ffprobePreparedStreamsSummary ? (
                            <div>
                              <dt className="text-zinc-600">ffprobe prepared streams</dt>
                              <dd className="mt-0.5 break-words text-zinc-400">{a.ffprobePreparedStreamsSummary}</dd>
                            </div>
                          ) : null}
                          {a.ffprobePreparedJsonTrunc ? (
                            <div>
                              <dt className="text-zinc-600">ffprobe prepared JSON (truncated)</dt>
                              <dd className="mt-1 max-h-48 overflow-y-auto rounded-lg bg-black/50 p-2 font-mono text-[9px] leading-snug text-zinc-500">{a.ffprobePreparedJsonTrunc}</dd>
                            </div>
                          ) : null}
                          {a.probeStderrTail ? (
                            <div>
                              <dt className="text-zinc-600">FFmpeg / ffprobe (tail)</dt>
                              <dd className="mt-1 max-h-40 overflow-y-auto rounded-lg bg-black/50 p-2 font-mono text-[10px] leading-snug text-zinc-400">
                                {a.probeStderrTail}
                              </dd>
                            </div>
                          ) : null}
                        </dl>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4 flex flex-col gap-2 border-t border-white/[0.06] pt-4 sm:flex-row sm:flex-wrap">
                    <button
                      type="button"
                      disabled={convertBusy || renderBusy || !brief.videoStoragePaths[0]}
                      onClick={() => void runConvertForRender()}
                      className="rounded-xl bg-white px-4 py-2.5 text-center text-sm font-semibold text-zinc-950 transition hover:brightness-105 disabled:opacity-40"
                    >
                      {convertBusy ? "Converting…" : "Convert to render-safe MP4"}
                    </button>
                    {brief.videoRenderConvertedPath ? (
                      <button
                        type="button"
                        disabled={convertBusy || renderBusy}
                        onClick={() => {
                          const next = mergeProjectBrief({ videoRenderConvertedPath: null });
                          if (next) setBrief(next);
                        }}
                        className="rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-white/10 disabled:opacity-40"
                      >
                        Clear converted override
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
              {renderBusy || renderStage === "done" ? (
                <div className="rounded-xl border border-white/[0.06] bg-black/35 px-4 py-3 text-sm text-zinc-300">
                  <p className="font-medium text-white">
                    {renderPoll.active
                      ? renderPoll.label
                      : renderStage
                        ? RENDER_STAGE_LABELS[renderStage] ?? renderStage
                        : "Starting…"}
                  </p>
                  {renderDetail ? <p className="mt-1 text-xs text-zinc-500">{renderDetail}</p> : null}
                  {renderBusy ? (
                    <div className="mt-2 flex items-center gap-2 text-xs text-zinc-500">
                      <span
                        className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/20 border-t-white"
                        aria-hidden
                      />
                      <span>Usually a few minutes.</span>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {brief.lastRenderStoragePath && !finalRenderSrc && finalRenderSignError ? (
                <p className="text-center text-xs text-amber-200/90">{finalRenderSignError}</p>
              ) : null}
              {brief.lastRenderStoragePath && !finalRenderSrc && !finalRenderSignError ? (
                <p className="text-center text-xs text-zinc-500">Opening render…</p>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <CreatorControlPanel
        value={creatorControls}
        onChange={setCreatorControls}
        onSavePreset={() => {
          const next = mergeProjectBrief({ creatorRenderControls: creatorControls });
          if (next) setBrief(next);
          setExportToast("Creator preset saved to this project.");
          window.setTimeout(() => setExportToast(null), 3200);
        }}
        onReset={() => {
          setCreatorControls({ ...DEFAULT_CREATOR_RENDER_CONTROLS });
          const next = mergeProjectBrief({ creatorRenderControls: DEFAULT_CREATOR_RENDER_CONTROLS });
          if (next) setBrief(next);
        }}
        onRenderPreviewAgain={() => void startTimelineRender()}
        disabled={timelineLoading && previewRenderMode !== "safe"}
        renderBusy={renderBusy}
        canRender={Boolean(
          brief.videoStoragePaths.length && (previewRenderMode === "safe" || brief.aiEditTimelinePlan),
        )}
      />

      <AudioLibrarySection
        musicId={brief.audioLibraryMusicId}
        sfxIds={brief.audioLibrarySfxIds}
        onPersist={(patch) => {
          const next = mergeProjectBrief(patch);
          if (next) setBrief(next);
        }}
      />

      <section className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={analysisLoading || !brief.videoStoragePaths.length}
          onClick={() => void generateVideoAnalysis()}
          className="rounded-full border border-white/10 bg-white/[0.04] px-5 py-2.5 text-sm font-medium text-zinc-200 transition hover:border-white/18 hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
        >
          {analysisLoading ? "Analyzing…" : brief.videoAnalysis ? "Re-analyze" : "Analyze"}
        </button>
        <button
          type="button"
          disabled={directorLoading}
          onClick={() => void generateDirectorPlan()}
          className="rounded-full border border-white/10 bg-white/[0.04] px-5 py-2.5 text-sm font-medium text-zinc-200 transition hover:border-white/18 hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
        >
          {directorLoading ? "Planning…" : brief.aiDirectorPlan ? "Re-plan" : "Director plan"}
        </button>
        <button
          type="button"
          disabled={timelineLoading}
          onClick={() => void generateEditTimeline()}
          className="rounded-full border border-white/10 bg-white/[0.04] px-5 py-2.5 text-sm font-medium text-zinc-200 transition hover:border-white/18 hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
        >
          {timelineLoading ? "Building…" : brief.aiEditTimelinePlan ? "Re-build timeline" : "Edit timeline"}
        </button>
      </section>

      <div className="space-y-2">
        {analysisError ? (
          <p className="rounded-xl border border-rose-500/25 bg-rose-950/30 px-4 py-3 text-sm text-rose-100" role="alert">
            {analysisError}
          </p>
        ) : null}
        {directorError ? (
          <p className="rounded-xl border border-rose-500/25 bg-rose-950/30 px-4 py-3 text-sm text-rose-100" role="alert">
            {directorError}
          </p>
        ) : null}
        {timelineError ? (
          <p className="rounded-xl border border-rose-500/25 bg-rose-950/30 px-4 py-3 text-sm text-rose-100" role="alert">
            {timelineError}
          </p>
        ) : null}
      </div>

      {(analysisLoading || directorLoading || timelineLoading) && (
        <p className="text-center text-xs text-zinc-500">Working…</p>
      )}

      {brief.aiEditTimelinePlan && !timelineLoading ? (
        <CinematicTimelineSection plan={brief.aiEditTimelinePlan} lengthSec={brief.lengthSec} />
      ) : null}

      <div className="space-y-2 pt-2">
        <details className="group creatr-details rounded-2xl border border-white/[0.07] bg-zinc-950/35 backdrop-blur-md">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-left md:px-6">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Understanding</p>
              <p className="mt-1 text-sm font-medium text-zinc-100">
                {brief.videoAnalysis
                  ? `${VIDEO_CONTENT_TYPE_LABELS[brief.videoAnalysis.contentType]} · ${(brief.videoAnalysis.confidence * 100).toFixed(0)}%`
                  : analysisLoading
                    ? "Running…"
                    : "Not run yet"}
              </p>
            </div>
            <Chevron className="shrink-0 text-zinc-500 transition group-open:rotate-180" />
          </summary>
          <div className="border-t border-white/[0.06] px-5 pb-5 pt-2 md:px-6">
            {!brief.videoStoragePaths.length ? (
              <p className="text-sm text-zinc-500">Add a source clip in your brief first.</p>
            ) : null}
            {brief.videoAnalysis && !analysisLoading ? (
              <div className="space-y-4 pt-2">
                <p className="text-sm leading-relaxed text-zinc-200">{brief.videoAnalysis.explanation}</p>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-xl border border-white/[0.06] bg-black/30 p-4">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Visual</p>
                    <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">{brief.videoAnalysis.visualNotes}</p>
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-black/30 p-4">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Audio</p>
                    <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">{brief.videoAnalysis.audioTranscriptNotes}</p>
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-black/30 p-4 md:col-span-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Recommended</p>
                    <p className="mt-2 text-sm text-zinc-200">{brief.videoAnalysis.recommendedEditStyle}</p>
                  </div>
                </div>
              </div>
            ) : null}
            {!brief.videoAnalysis && !analysisLoading && !analysisError && brief.videoStoragePaths.length > 0 ? (
              <p className="pt-2 text-sm text-zinc-500">Tap Analyze to classify this clip.</p>
            ) : null}
            <details className="creatr-details mt-4 rounded-xl border border-white/[0.05] bg-black/25 px-3 py-2">
              <summary className="cursor-pointer text-xs text-zinc-500 hover:text-zinc-300">Run details</summary>
              <dl className="mt-3 space-y-2 font-mono text-[10px] text-zinc-500">
                {brief.videoAnalysisGeneratedAt ? (
                  <div>
                    <dt className="text-zinc-600">When</dt>
                    <dd>{new Date(brief.videoAnalysisGeneratedAt).toLocaleString()}</dd>
                  </div>
                ) : null}
                {brief.videoAnalysisModel ? (
                  <div>
                    <dt className="text-zinc-600">Model</dt>
                    <dd>{brief.videoAnalysisModel}</dd>
                  </div>
                ) : null}
                {brief.videoAnalysisFrameCount != null ? (
                  <div>
                    <dt className="text-zinc-600">Frames</dt>
                    <dd>{brief.videoAnalysisFrameCount}</dd>
                  </div>
                ) : null}
                {brief.videoAnalysisSourcePath ? (
                  <div>
                    <dt className="text-zinc-600">Path</dt>
                    <dd className="break-all">{brief.videoAnalysisSourcePath}</dd>
                  </div>
                ) : null}
              </dl>
            </details>
          </div>
        </details>

        <details className="group creatr-details rounded-2xl border border-white/[0.07] bg-zinc-950/35 backdrop-blur-md">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-left md:px-6">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Director plan</p>
              <p className="mt-1 line-clamp-2 text-sm font-medium text-zinc-200">
                {(() => {
                  const plan = brief.aiDirectorPlan;
                  const storyHook = plan?.storytellingSuggestedHook?.trim();
                  if (storyHook && storyHook !== "—") return storyHook;
                  return plan?.hookFirstSeconds ?? (directorLoading ? "Generating…" : "Not generated yet");
                })()}
              </p>
            </div>
            <Chevron className="shrink-0 text-zinc-500 transition group-open:rotate-180" />
          </summary>
          <div className="border-t border-white/[0.06] px-5 pb-5 pt-3 md:px-6">
            {brief.aiDirectorPlan && !directorLoading ? (
              <>
                <div className="grid gap-3 md:grid-cols-2">
                  {DIRECTOR_PLAN_SECTIONS.map(({ key, title }) => (
                    <article key={key} className="rounded-xl border border-white/[0.06] bg-black/30 p-4">
                      <h3 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">{title}</h3>
                      <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-zinc-200">
                        {brief.aiDirectorPlan![key]}
                      </p>
                    </article>
                  ))}
                </div>
                {directorPlanHasStorytellingBreakdown(brief.aiDirectorPlan) ? (
                  <div className="mt-4 rounded-xl border border-violet-500/20 bg-violet-950/20 p-4 md:p-5">
                    <h3 className="text-[10px] font-semibold uppercase tracking-wider text-violet-300/90">
                      Storytelling breakdown
                    </h3>
                    <p className="mt-1 text-xs text-zinc-500">
                      Location → action → thought → visible emotion → dialogue (structure for this clip only).
                    </p>
                    <div className="mt-3 grid gap-3 md:grid-cols-2">
                      {AI_DIRECTOR_STORYTELLING_KEYS.map((key) => {
                        const text = brief.aiDirectorPlan![key];
                        if (typeof text !== "string" || !text.trim() || text.trim() === "—") return null;
                        return (
                          <article key={key} className="rounded-lg border border-white/[0.06] bg-black/25 p-3">
                            <h4 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                              {STORYTELLING_BREAKDOWN_LABELS[key]}
                            </h4>
                            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-zinc-200">{text}</p>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
            <details className="creatr-details mt-4 rounded-xl border border-white/[0.05] bg-black/25 px-3 py-2">
              <summary className="cursor-pointer text-xs text-zinc-500 hover:text-zinc-300">Generation details</summary>
              <p className="mt-2 font-mono text-[10px] text-zinc-500">
                {brief.aiDirectorPlanGeneratedAt
                  ? new Date(brief.aiDirectorPlanGeneratedAt).toLocaleString()
                  : "—"}{" "}
                {brief.aiDirectorPlanModel ? `· ${brief.aiDirectorPlanModel}` : ""}
              </p>
            </details>
          </div>
        </details>

        {(brief.transcript || brief.transcriptSegments?.length) ? (
          <details className="group creatr-details rounded-2xl border border-white/[0.07] bg-zinc-950/35 backdrop-blur-md">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-left md:px-6">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Transcript</p>
                <p className="mt-1 text-sm font-medium text-zinc-200">Full text</p>
              </div>
              <Chevron className="shrink-0 text-zinc-500 transition group-open:rotate-180" />
            </summary>
            <div className="border-t border-white/[0.06] px-5 pb-5 pt-3 md:px-6">
              <div className="max-h-64 overflow-y-auto rounded-xl border border-white/[0.06] bg-black/40 p-4 text-sm leading-relaxed text-zinc-200">
                {brief.transcript?.trim() || "—"}
              </div>
              <details className="creatr-details mt-3 rounded-xl border border-white/[0.05] bg-black/25 px-3 py-2">
                <summary className="cursor-pointer text-xs text-zinc-500 hover:text-zinc-300">Transcription meta</summary>
                <p className="mt-2 font-mono text-[10px] text-zinc-500">
                  {brief.transcriptModel ?? "—"} · {brief.transcriptLanguage ?? "—"} ·{" "}
                  {brief.transcribedAt ? new Date(brief.transcribedAt).toLocaleString() : "—"}
                </p>
              </details>
            </div>
          </details>
        ) : null}

        <details className="group creatr-details rounded-2xl border border-white/[0.07] bg-zinc-950/35 backdrop-blur-md">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-left md:px-6">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Creative brief</p>
              <p className="mt-1 line-clamp-2 text-sm font-medium text-zinc-200">{brief.editingPrompt}</p>
            </div>
            <Chevron className="shrink-0 text-zinc-500 transition group-open:rotate-180" />
          </summary>
          <div className="border-t border-white/[0.06] px-5 pb-5 pt-3 md:px-6">
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-200">{brief.editingPrompt}</p>
            <p className="mt-4 text-xs leading-relaxed text-zinc-500">{buildAppliedStyleSummary(brief)}</p>
          </div>
        </details>

        <details className="group creatr-details rounded-2xl border border-white/[0.07] bg-zinc-950/35 backdrop-blur-md">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-left md:px-6">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">More exports</p>
              <p className="mt-1 text-sm font-medium text-zinc-200">Platform targets (preview)</p>
            </div>
            <Chevron className="shrink-0 text-zinc-500 transition group-open:rotate-180" />
          </summary>
          <div className="border-t border-white/[0.06] px-5 pb-5 pt-4 md:px-6">
            <ul className="grid gap-3 sm:grid-cols-2">
              {presets.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onExportMock(p.title)}
                    className="flex w-full flex-col rounded-2xl border border-white/10 bg-black/35 p-4 text-left transition hover:border-white/20 hover:bg-black/45"
                  >
                    <span className="text-sm font-semibold text-white">{p.title}</span>
                    <span className="mt-1 text-[11px] text-zinc-500">{p.spec}</span>
                    <span className="mt-2 inline-flex w-fit rounded-full border border-white/10 px-2 py-0.5 text-[10px] text-zinc-400">
                      {p.badge}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onExportMock("Master bundle")}
                className="btn-primary flex-1 px-4 py-2.5 text-xs sm:flex-none sm:text-sm"
              >
                Bundle (mock)
              </button>
              <button
                type="button"
                onClick={() => onExportMock("Project package")}
                className="btn-secondary flex-1 px-4 py-2.5 text-xs sm:flex-none sm:text-sm"
              >
                Package (mock)
              </button>
            </div>
          </div>
        </details>

        <details className="group creatr-details rounded-2xl border border-white/[0.07] bg-zinc-950/35 backdrop-blur-md">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-left md:px-6">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Previous renders</p>
              <p className="mt-1 text-sm font-medium text-zinc-200">
                {renderHistoryLoading ? "Loading…" : `${renderHistory.length} in cloud`}
              </p>
            </div>
            <Chevron className="shrink-0 text-zinc-500 transition group-open:rotate-180" />
          </summary>
          <div className="border-t border-white/[0.06] px-5 pb-5 pt-4 md:px-6">
            {renderHistoryError ? <p className="mb-3 text-xs text-amber-200/90">{renderHistoryError}</p> : null}
            {renderHistory.length === 0 && !renderHistoryLoading ? (
              <p className="text-sm text-zinc-500">No earlier renders yet.</p>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-3">
                {renderHistory.map((entry) => (
                  <li key={entry.path} className="overflow-hidden rounded-2xl border border-white/[0.08] bg-black/40">
                    <div className="aspect-[9/16] bg-black">
                      {entry.signedUrl ? (
                        <video className="h-full w-full object-contain" src={entry.signedUrl} controls playsInline preload="metadata" />
                      ) : (
                        <div className="flex h-full items-center p-2 text-center text-[11px] text-amber-200/90">
                          {entry.signError ?? "Unavailable"}
                        </div>
                      )}
                    </div>
                    <div className="p-3">
                      <button
                        type="button"
                        disabled={!entry.signedUrl}
                        onClick={() => void downloadHistoryEntry(entry)}
                        className="w-full rounded-xl border border-white/12 bg-white/[0.06] py-2 text-xs font-semibold text-white transition hover:bg-white/[0.1] disabled:opacity-40"
                      >
                        Download
                      </button>
                      <details className="creatr-details mt-2">
                        <summary className="cursor-pointer text-[10px] text-zinc-600">Info</summary>
                        <p className="mt-1 break-all font-mono text-[9px] text-zinc-600">{entry.path}</p>
                        <p className="mt-1 text-[10px] text-zinc-600">
                          {entry.updatedAt ? new Date(entry.updatedAt).toLocaleString() : "—"}
                        </p>
                      </details>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>

        <details className="group creatr-details rounded-2xl border border-white/[0.07] bg-zinc-950/35 backdrop-blur-md">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-left md:px-6">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Storage paths</p>
            <Chevron className="shrink-0 text-zinc-500 transition group-open:rotate-180" />
          </summary>
          <div className="border-t border-white/[0.06] px-5 pb-5 pt-3 font-mono text-[10px] text-zinc-500 md:px-6">
            <p className="text-zinc-600">Source ({VIDEO_BUCKET})</p>
            {brief.videoStoragePaths.map((p) => (
              <code key={p} className="mt-1 block break-all text-zinc-500">
                {p}
              </code>
            ))}
            {brief.videoRenderConvertedPath ? (
              <>
                <p className="mt-4 text-zinc-600">Render primary override ({VIDEO_BUCKET})</p>
                <code className="mt-1 block break-all text-emerald-200/80">{brief.videoRenderConvertedPath}</code>
              </>
            ) : null}
            {brief.lastRenderStoragePath ? (
              <>
                <p className="mt-4 text-zinc-600">Last render ({RENDERED_VIDEOS_BUCKET})</p>
                <code className="mt-1 block break-all text-zinc-500">{brief.lastRenderStoragePath}</code>
              </>
            ) : null}
          </div>
        </details>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.06] pt-8">
        <Link href="/processing" className="text-sm font-medium text-zinc-500 transition hover:text-zinc-300">
          ← Processing
        </Link>
        <Link href="/dashboard" className="btn-primary px-6 py-2.5 text-sm">
          Dashboard
        </Link>
      </footer>
    </div>
  );
}
