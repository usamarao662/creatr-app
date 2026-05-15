"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { createClient } from "@/lib/supabase/client";
import { VIDEO_BUCKET } from "@/lib/storage/constants";
import { listUserVideoPaths } from "@/lib/storage/list-user-videos";
import {
  type BriefLengthSec,
  type BriefMood,
  type BriefPlatform,
  type BriefStyle,
  DEFAULT_EDIT_STYLE_PRESET,
  EDIT_STYLE_PRESET_OPTIONS,
  LENGTH_OPTIONS,
  MOOD_OPTIONS,
  PLATFORM_OPTIONS,
  STYLE_OPTIONS,
  clearPendingVideoPaths,
  readActiveProjectId,
  readPendingOriginalByProxy,
  readPendingVideoPaths,
  saveProjectBrief,
  writeActiveProjectId,
  type EditStylePresetId,
  type ProjectBrief,
  writePendingVideoPaths,
} from "@/lib/project/brief";
import { createUserProject } from "@/lib/project/projects";
import { talkingHeadPromptDetected } from "@/lib/project/edit-style-presets";

type Step = "form" | "summary";

const PREVIEW_SIGN_SEC = 3600;

/** Visual anchor per preset — makes scan-picking faster than text alone. */
const PRESET_VISUAL: Record<EditStylePresetId, { emoji: string }> = {
  cinematic: { emoji: "🎬" },
  travel_vlog: { emoji: "✈️" },
  documentary: { emoji: "🎞️" },
  comedy_skit: { emoji: "🎭" },
  luxury: { emoji: "✨" },
  product: { emoji: "📦" },
  talking_head: { emoji: "🎙️" },
  fast_social_reel: { emoji: "⚡" },
};

function optionLabel<T extends string | number>(
  options: { id: T; label: string }[],
  id: T,
): string {
  return options.find((o) => o.id === id)?.label ?? String(id);
}

function ChoiceRow<T extends string | number>({
  label,
  options,
  value,
  onChange,
  name,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  /** Must be unique per row: platform | style | mood | length (scopes native radio groups). */
  name: "platform" | "style" | "mood" | "length";
}) {
  return (
    <div className="mt-6">
      <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-500">{label}</p>
      {/* Separate form owner per group so browsers never merge radios across rows. */}
      <form className="contents" onSubmit={(e) => e.preventDefault()}>
        <div className="mt-2.5 flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
          {options.map((opt) => {
            const selected = opt.id === value;
            const suffix = String(opt.id).replace(/[^a-zA-Z0-9_-]/g, "-");
            const inputId = `${name}-${suffix}`;
            return (
              <label
                key={String(opt.id)}
                htmlFor={inputId}
                className={`inline-flex cursor-pointer select-none rounded-2xl border px-4 py-2.5 text-sm font-medium transition focus-within:ring-2 focus-within:ring-violet-400/45 ${
                  selected
                    ? "border-white/25 bg-white/[0.12] text-white shadow-[0_0_0_1px_rgba(255,255,255,0.06)_inset]"
                    : "border-white/10 bg-black/30 text-zinc-400 hover:border-white/18 hover:bg-white/[0.05] hover:text-zinc-200"
                }`}
              >
                <input
                  id={inputId}
                  type="radio"
                  name={name}
                  value={String(opt.id)}
                  checked={selected}
                  onChange={() => onChange(opt.id)}
                  className="sr-only"
                />
                {opt.label}
              </label>
            );
          })}
        </div>
      </form>
    </div>
  );
}

async function runWithConcurrency<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>) {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let index = 0;
  async function runWorker() {
    while (true) {
      const i = index++;
      if (i >= items.length) break;
      await worker(items[i]);
    }
  }
  await Promise.all(Array.from({ length: limit }, () => runWorker()));
}

export function CreativePromptWorkspace() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [step, setStep] = useState<Step>("form");
  const [videoPaths, setVideoPaths] = useState<string[]>([]);
  const [previewByPath, setPreviewByPath] = useState<Record<string, string>>({});
  const [previewHint, setPreviewHint] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [libraryPaths, setLibraryPaths] = useState<string[]>([]);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(false);

  const [editingPrompt, setEditingPrompt] = useState("");
  const [platform, setPlatform] = useState<BriefPlatform>("tiktok");
  const [style, setStyle] = useState<BriefStyle>("cinematic");
  const [mood, setMood] = useState<BriefMood>("emotional");
  const [lengthSec, setLengthSec] = useState<BriefLengthSec>(30);
  const [editStylePreset, setEditStylePreset] = useState<EditStylePresetId>(DEFAULT_EDIT_STYLE_PRESET);

  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (talkingHeadPromptDetected(editingPrompt)) {
      setEditStylePreset("talking_head");
    }
  }, [editingPrompt]);

  useEffect(() => {
    setVideoPaths(readPendingVideoPaths() ?? []);
    setHydrated(true);
  }, []);

  const refreshLibrary = useCallback(
    async (uid: string) => {
      setLibraryLoading(true);
      setLibraryError(null);
      const { paths, error } = await listUserVideoPaths(supabase, uid);
      setLibraryLoading(false);
      if (error) {
        setLibraryError(error);
        setLibraryPaths([]);
        return;
      }
      setLibraryPaths(paths);
    },
    [supabase],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (cancelled) return;
      const uid = session?.user?.id ?? null;
      setUserId(uid);
      setAuthReady(true);
      if (uid) await refreshLibrary(uid);
      else {
        setLibraryPaths([]);
        setLibraryLoading(false);
      }
    })();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const uid = session?.user?.id ?? null;
      setUserId(uid);
      if (uid) void refreshLibrary(uid);
      else {
        setLibraryPaths([]);
        setLibraryError(null);
        setLibraryLoading(false);
      }
    });
    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, [supabase, refreshLibrary]);

  const displayPaths = useMemo(() => {
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const p of libraryPaths) {
      if (!seen.has(p)) {
        seen.add(p);
        ordered.push(p);
      }
    }
    for (const p of videoPaths) {
      if (!seen.has(p)) {
        seen.add(p);
        ordered.push(p);
      }
    }
    return ordered;
  }, [libraryPaths, videoPaths]);

  const togglePath = useCallback((path: string) => {
    setVideoPaths((prev) => {
      const next = prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path];
      next.sort();
      writePendingVideoPaths(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const paths = step === "summary" ? videoPaths : displayPaths;
    if (paths.length === 0) return;
    let cancelled = false;
    setPreviewHint(null);
    void (async () => {
      const next: Record<string, string> = {};
      let anyErr = false;
      await runWithConcurrency(paths, 4, async (path) => {
        const { data, error } = await supabase.storage.from(VIDEO_BUCKET).createSignedUrl(path, PREVIEW_SIGN_SEC);
        if (cancelled) return;
        if (!error && data?.signedUrl) next[path] = data.signedUrl;
        else anyErr = true;
      });
      if (cancelled) return;
      setPreviewByPath(next);
      if (anyErr && Object.keys(next).length < paths.length) {
        setPreviewHint("Some clips could not be signed for preview; paths are still listed.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [step, supabase, videoPaths, displayPaths]);

  const hasVideo = videoPaths.length > 0;

  const draftSummary = useMemo(
    () => ({
      editingPrompt: editingPrompt.trim(),
      platform,
      style,
      mood,
      lengthSec,
      editStylePreset,
      videoStoragePaths: videoPaths,
    }),
    [editingPrompt, platform, style, mood, lengthSec, editStylePreset, videoPaths],
  );

  const goToSummary = () => {
    setFormError(null);
    if (!draftSummary.editingPrompt) {
      setFormError("Add an editing prompt so we know how to treat your footage.");
      return;
    }
    if (!hasVideo) {
      setFormError("Select at least one video from your library (or continue from upload with paths in session).");
      return;
    }
    setStep("summary");
  };

  const confirmBrief = useCallback(async () => {
    const originals = readPendingOriginalByProxy();
    const videoOriginalByProxyPath: Record<string, string> = {};
    for (const p of draftSummary.videoStoragePaths) {
      const o = originals[p];
      if (typeof o === "string" && o.length > 0) videoOriginalByProxyPath[p] = o;
    }

    let projectId = readActiveProjectId();
    if (!projectId && userId) {
      const { project, error } = await createUserProject(supabase, userId);
      if (error) {
        setFormError(error);
        return;
      }
      projectId = project?.id ?? null;
      if (projectId) writeActiveProjectId(projectId);
    }

    const brief: ProjectBrief = {
      id: projectId ?? crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      editingPrompt: draftSummary.editingPrompt,
      platform: draftSummary.platform,
      style: draftSummary.style,
      mood: draftSummary.mood,
      lengthSec: draftSummary.lengthSec,
      editStylePreset: draftSummary.editStylePreset,
      videoStoragePaths: [...draftSummary.videoStoragePaths],
      ...(Object.keys(videoOriginalByProxyPath).length > 0 ? { videoOriginalByProxyPath } : {}),
    };
    saveProjectBrief(brief);
    clearPendingVideoPaths();
    router.push("/processing");
  }, [draftSummary, router, supabase, userId]);

  if (!hydrated) {
    return (
      <div className="page-shell flex min-h-[40vh] items-center justify-center">
        <p className="text-sm text-zinc-600">Loading…</p>
      </div>
    );
  }

  const showLibraryEmpty =
    authReady && userId && !libraryLoading && libraryPaths.length === 0 && !libraryError;
  const noClipsAnywhere = displayPaths.length === 0;

  if (step === "summary") {
    const presetOpt = EDIT_STYLE_PRESET_OPTIONS.find((o) => o.id === draftSummary.editStylePreset);
    return (
      <div className="page-shell mx-auto max-w-3xl space-y-10 pb-20">
        <header className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">Ready when you are</h1>
          <p className="text-sm text-zinc-500">Quick check — then we move into processing.</p>
        </header>

        <section className="overflow-hidden rounded-3xl border border-white/[0.08] bg-zinc-950/40 shadow-[0_32px_120px_-48px_rgba(0,0,0,0.9)] backdrop-blur-xl">
          <div className="border-b border-white/[0.06] px-6 py-5 md:px-8">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.22em] text-zinc-500">Selected clips</h2>
            {previewHint ? (
              <p className="mt-2 text-xs text-amber-200/90" role="status">
                {previewHint}
              </p>
            ) : null}
          </div>
          <div className="grid gap-px bg-white/[0.04] sm:grid-cols-2">
            {videoPaths.map((p) => {
              const url = previewByPath[p];
              const basename = p.includes("/") ? p.slice(p.lastIndexOf("/") + 1) : p;
              return (
                <figure key={p} className="bg-zinc-950/80">
                  <div className="aspect-video bg-black">
                    {url ? (
                      <video className="h-full w-full object-cover" src={url} controls playsInline preload="metadata" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-zinc-600">Loading…</div>
                    )}
                  </div>
                  <figcaption className="px-4 py-3">
                    <p className="truncate text-sm font-medium text-zinc-200">{basename}</p>
                    <details className="creatr-details mt-2">
                      <summary className="cursor-pointer text-[11px] text-zinc-600 hover:text-zinc-400">Storage path</summary>
                      <code className="mt-2 block break-all font-mono text-[10px] leading-relaxed text-zinc-500">{p}</code>
                    </details>
                  </figcaption>
                </figure>
              );
            })}
          </div>

          <div className="space-y-6 px-6 py-8 md:px-8">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Direction</p>
              <p className="mt-3 whitespace-pre-wrap text-base leading-relaxed text-zinc-100">{draftSummary.editingPrompt}</p>
            </div>

            <div className="flex flex-wrap gap-2">
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200">
                {optionLabel(PLATFORM_OPTIONS, draftSummary.platform)}
              </span>
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200">
                {optionLabel(LENGTH_OPTIONS, draftSummary.lengthSec)}
              </span>
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200">
                {optionLabel(STYLE_OPTIONS, draftSummary.style)}
              </span>
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200">
                {optionLabel(MOOD_OPTIONS, draftSummary.mood)}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/25 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-100">
                <span aria-hidden>{PRESET_VISUAL[draftSummary.editStylePreset].emoji}</span>
                {presetOpt?.label ?? draftSummary.editStylePreset}
              </span>
            </div>
            {presetOpt ? <p className="text-sm text-zinc-500">{presetOpt.hint}</p> : null}

            <details className="creatr-details rounded-2xl border border-white/[0.06] bg-black/25 px-4 py-3">
              <summary className="cursor-pointer text-xs font-medium text-zinc-400 hover:text-zinc-200">
                What happens next
              </summary>
              <p className="mt-3 text-xs leading-relaxed text-zinc-500">
                Processing runs in your browser session, then you land on Preview. Your brief is saved in this session
                until you clear site data.
              </p>
            </details>
          </div>
        </section>

        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={() => setStep("form")} className="btn-secondary px-6 py-2.5 text-sm">
            Edit
          </button>
          <button type="button" onClick={() => void confirmBrief()} className="btn-primary px-6 py-2.5 text-sm">
            Continue
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page-shell mx-auto max-w-4xl space-y-10 pb-24">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">Your direction</h1>
        <p className="max-w-md text-sm text-zinc-500">Clips, prompt, and an edit style — keep it simple.</p>
      </header>

      {!authReady ? <p className="text-sm text-zinc-600">One moment…</p> : null}

      {libraryError ? (
        <div
          className="flex flex-col gap-3 rounded-2xl border border-rose-500/25 bg-rose-950/30 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
          role="alert"
        >
          <p className="text-sm text-rose-100">Library couldn&apos;t load.</p>
          {userId ? (
            <button
              type="button"
              onClick={() => void refreshLibrary(userId)}
              className="btn-secondary shrink-0 self-start px-4 py-2 text-xs sm:self-auto"
            >
              Retry
            </button>
          ) : null}
          <details className="creatr-details w-full border-t border-white/[0.06] pt-3 sm:w-auto sm:border-0 sm:pt-0">
            <summary className="cursor-pointer text-xs text-rose-200/70 hover:text-rose-100">Error detail</summary>
            <p className="mt-2 max-w-prose text-xs leading-relaxed text-rose-200/85">{libraryError}</p>
          </details>
        </div>
      ) : null}

      {authReady && !userId ? (
        <div
          className="flex flex-col gap-4 rounded-3xl border border-white/[0.08] bg-zinc-950/50 px-5 py-5 backdrop-blur-md sm:flex-row sm:items-center sm:justify-between sm:px-6"
          role="status"
        >
          <p className="text-sm font-medium text-zinc-200">Sign in to load your clips</p>
          <div className="flex flex-wrap gap-2">
            <Link href="/login" className="btn-primary px-5 py-2.5 text-sm">
              Log in
            </Link>
            <Link href="/upload" className="btn-secondary px-5 py-2.5 text-sm">
              Upload
            </Link>
          </div>
          <details className="creatr-details w-full border-t border-white/[0.06] pt-4 sm:w-auto sm:border-0 sm:pt-0">
            <summary className="cursor-pointer text-xs text-zinc-500 hover:text-zinc-300">Why?</summary>
            <p className="mt-2 text-xs leading-relaxed text-zinc-600">
              Your library lives in Storage under your account. We need a session to list paths and sign previews.
            </p>
          </details>
        </div>
      ) : null}

      {authReady && userId && noClipsAnywhere && !libraryLoading && !libraryError ? (
        <div
          className="flex flex-col gap-4 rounded-3xl border border-amber-400/15 bg-amber-950/20 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6"
          role="status"
        >
          <p className="text-sm text-amber-100/95">No clips yet — upload to get started.</p>
          <Link href="/upload" className="btn-primary shrink-0 px-5 py-2.5 text-sm">
            Upload
          </Link>
          <details className="creatr-details w-full border-t border-white/[0.06] pt-4 sm:ml-4 sm:w-auto sm:border-0 sm:pt-0">
            <summary className="cursor-pointer text-xs text-amber-200/60 hover:text-amber-100/90">Details</summary>
            <p className="mt-2 font-mono text-[10px] leading-relaxed text-amber-200/50">
              Bucket {VIDEO_BUCKET} · prefix {userId}
            </p>
          </details>
        </div>
      ) : null}

      {authReady && displayPaths.length > 0 && !hasVideo ? (
        <p className="text-center text-xs text-zinc-500">Tap clips below to include them in this project.</p>
      ) : null}

      <section className="overflow-hidden rounded-3xl border border-white/[0.08] bg-zinc-950/35 shadow-[0_32px_100px_-40px_rgba(0,0,0,0.85)] backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4 md:px-7">
          <div>
            <h2 className="text-lg font-medium tracking-tight text-white">Clips</h2>
            {hasVideo ? (
              <p className="mt-0.5 text-xs text-zinc-500">
                {videoPaths.length} selected
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-zinc-500">Choose what we&apos;re editing</p>
            )}
          </div>
          {userId ? (
            <button
              type="button"
              disabled={libraryLoading}
              onClick={() => void refreshLibrary(userId)}
              className="rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-xs font-medium text-zinc-300 transition hover:border-white/20 hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
            >
              {libraryLoading ? "Refreshing…" : "Refresh"}
            </button>
          ) : null}
        </div>

        <div className="px-5 pb-6 pt-2 md:px-7">
          {libraryLoading && displayPaths.length === 0 ? (
            <p className="mt-6 text-sm text-zinc-600">Loading clips…</p>
          ) : null}

          {showLibraryEmpty && videoPaths.length === 0 ? (
            <p className="mt-4 text-xs text-zinc-600">Nothing in your folder yet.</p>
          ) : null}

          {displayPaths.length > 0 ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {displayPaths.map((path) => {
                const selected = videoPaths.includes(path);
                const url = previewByPath[path];
                const basename = path.includes("/") ? path.slice(path.lastIndexOf("/") + 1) : path;
                const inputId = `creatr-clip-${encodeURIComponent(path).replace(/%/g, "")}`;
                return (
                  <div
                    key={path}
                    className={`relative overflow-hidden rounded-2xl border transition ${
                      selected
                        ? "border-white/25 bg-white/[0.06] shadow-[0_0_0_1px_rgba(250,250,250,0.08)_inset,0_20px_50px_-24px_rgba(139,92,246,0.35)]"
                        : "border-white/[0.08] bg-black/30 hover:border-white/15"
                    }`}
                  >
                    <div className="flex items-center gap-2 px-3 py-2.5">
                      <input
                        id={inputId}
                        type="checkbox"
                        checked={selected}
                        onChange={() => togglePath(path)}
                        className="h-4 w-4 shrink-0 rounded border-white/20 bg-black/60 text-violet-500 focus:ring-violet-400/40"
                      />
                      <label htmlFor={inputId} className="min-w-0 flex-1 cursor-pointer truncate text-sm text-zinc-100">
                        {basename}
                      </label>
                    </div>
                    <label htmlFor={inputId} className="relative block aspect-video cursor-pointer bg-black">
                      {url ? (
                        <video
                          className="pointer-events-none h-full w-full object-cover"
                          src={url}
                          muted
                          playsInline
                          preload="metadata"
                          onLoadedData={(e) => {
                            e.currentTarget.pause();
                          }}
                        />
                      ) : (
                        <span className="flex h-full items-center justify-center text-xs text-zinc-600">Preview…</span>
                      )}
                      {selected ? (
                        <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-black">
                          In project
                        </span>
                      ) : null}
                    </label>
                    <details className="creatr-details border-t border-white/[0.05] px-3 py-2">
                      <summary className="cursor-pointer text-[11px] text-zinc-600 hover:text-zinc-400">Path</summary>
                      <code className="mt-2 block break-all font-mono text-[10px] leading-relaxed text-zinc-500">{path}</code>
                    </details>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      </section>

      <section className="relative z-10 space-y-8 rounded-3xl border border-white/[0.08] bg-zinc-950/35 px-5 py-7 shadow-[0_32px_100px_-40px_rgba(0,0,0,0.85)] backdrop-blur-xl md:px-8 md:py-9">
        <div>
          <label className="text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-500" htmlFor="editing-prompt">
            Direction
          </label>
          <textarea
            id="editing-prompt"
            rows={5}
            value={editingPrompt}
            onChange={(e) => setEditingPrompt(e.target.value)}
            placeholder="What should this feel like when it’s done?"
            className="creatr-input creatr-textarea mt-3 rounded-2xl border-white/10 bg-black/40 text-base"
          />
        </div>

        <ChoiceRow
          label="Platform"
          name="platform"
          options={PLATFORM_OPTIONS}
          value={platform}
          onChange={(id) => {
            console.log("platform changed", id);
            setPlatform(id);
          }}
        />

        <ChoiceRow
          label="Style"
          name="style"
          options={STYLE_OPTIONS}
          value={style}
          onChange={(id) => {
            console.log("style changed", id);
            setStyle(id);
          }}
        />

        <ChoiceRow
          label="Mood"
          name="mood"
          options={MOOD_OPTIONS}
          value={mood}
          onChange={(id) => {
            console.log("mood changed", id);
            setMood(id);
          }}
        />

        <ChoiceRow
          label="Length"
          name="length"
          options={LENGTH_OPTIONS}
          value={lengthSec}
          onChange={(id) => {
            console.log("length changed", id);
            setLengthSec(id);
          }}
        />

        <div className="border-t border-white/[0.06] pt-8">
          <div className="mb-4 flex items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-500">Edit style</p>
              <p className="mt-1 text-sm text-zinc-400">Sets rhythm, captions, and pacing across the pipeline.</p>
            </div>
          </div>
          <div
            className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-4"
            role="radiogroup"
            aria-label="Edit style preset"
          >
            {EDIT_STYLE_PRESET_OPTIONS.map((opt) => {
              const selected = opt.id === editStylePreset;
              const { emoji } = PRESET_VISUAL[opt.id];
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setEditStylePreset(opt.id)}
                  className={`relative flex min-h-[118px] flex-col rounded-2xl border p-4 text-left transition ${
                    selected
                      ? "border-amber-400/55 bg-gradient-to-br from-amber-500/20 via-amber-950/20 to-black/50 shadow-[0_0_0_1px_rgba(251,191,36,0.2)_inset,0_24px_48px_-20px_rgba(245,158,11,0.25)]"
                      : "border-white/10 bg-black/35 hover:border-white/18 hover:bg-black/50"
                  }`}
                >
                  {selected ? (
                    <span
                      className="pointer-events-none absolute right-3 top-3 h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.8)]"
                      aria-hidden
                    />
                  ) : null}
                  <span className="text-2xl leading-none" aria-hidden>
                    {emoji}
                  </span>
                  <span className="mt-3 block text-sm font-semibold tracking-tight text-white">{opt.label}</span>
                  <span className="mt-1 line-clamp-2 text-[11px] leading-snug text-zinc-500">{opt.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        {formError ? (
          <p className="text-sm text-rose-300" role="alert">
            {formError}
          </p>
        ) : null}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.06] pt-8">
        <Link href="/upload" className="text-sm font-medium text-zinc-500 transition hover:text-zinc-300">
          ← Upload
        </Link>
        <button type="button" onClick={goToSummary} className="btn-primary px-8 py-3 text-sm">
          Review
        </button>
      </div>
    </div>
  );
}
