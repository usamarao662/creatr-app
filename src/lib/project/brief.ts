/**
 * Client-side project brief for the upload → prompt → processing flow.
 * Persisted in sessionStorage until a real backend exists.
 */

import type { CreatorRenderControls } from "./creator-render-controls";
import type { EditStylePresetId } from "./edit-style-presets";
import { queuePersistProjectBrief } from "./brief-persist";
import { normalizeProjectBrief } from "./brief-normalize";

export type { EditStylePresetId } from "./edit-style-presets";
export {
  DEFAULT_EDIT_STYLE_PRESET,
  EDIT_STYLE_PRESET_OPTIONS,
  EDIT_STYLE_PRESETS,
  formatEditStylePresetForPrompt,
  getEditStylePreset,
} from "./edit-style-presets";

export const STORAGE_PENDING_VIDEO_PATHS = "creatr:pendingVideoPaths";
/** Maps proxy storage path → full-quality path when user opted into original upload. */
export const STORAGE_PENDING_ORIGINAL_BY_PROXY = "creatr:pendingOriginalByProxy";
export const STORAGE_PROJECT_BRIEF = "creatr:projectBrief";
/** Active Supabase project row id for this browser session. */
export const STORAGE_ACTIVE_PROJECT_ID = "creatr:activeProjectId";
/** Project id with a detached background render (polled across routes). */
export const STORAGE_TRACKED_RENDER_PROJECT = "creatr:trackedRenderProjectId";
/** Preview page render mode (safe vs advanced). */
export const STORAGE_PREVIEW_RENDER_MODE = "creatr:previewRenderMode:v2";
/** Set when user completes a download from Preview (MVP checklist). */
export const STORAGE_MVP_DOWNLOADED_AT = "creatr:mvpDownloadedAt";
/** Clears in-memory upload page UI (queue, library drawer, selections) without touching Storage. */
export const UPLOAD_WORKSPACE_RESET_EVENT = "creatr-upload-workspace-reset";

export type BriefPlatform = "tiktok" | "instagram_reels" | "youtube_shorts";

export type BriefStyle = "cinematic" | "fast-paced" | "documentary" | "luxury" | "vlog";

export type BriefMood = "emotional" | "energetic" | "clean" | "dramatic";

export type BriefLengthSec = 15 | 30 | 60;

/** Keys for the optional "Storytelling Breakdown" block on the AI Director Plan (narrative presets / vlog style). */
export const AI_DIRECTOR_STORYTELLING_KEYS = [
  "storytellingLocation",
  "storytellingAction",
  "storytellingThought",
  "storytellingEmotionVisible",
  "storytellingDialogue",
  "storytellingZoomMoment",
  "storytellingRemoveContext",
  "storytellingKeepDetail",
  "storytellingSuggestedHook",
] as const;

export type AiDirectorStorytellingKey = (typeof AI_DIRECTOR_STORYTELLING_KEYS)[number];

/** Structured edit plan from OpenAI (AI Director); persisted on the project brief. */
export type AiDirectorPlan = {
  hookFirstSeconds: string;
  storyStructure: string;
  suggestedSceneOrder: string;
  pacingNotes: string;
  captionStyle: string;
  suggestedCuts: string;
  soundMusicDirection: string;
  platformRetentionTips: string;
  finalCtaOrEnding: string;
} & Partial<Record<AiDirectorStorytellingKey, string>>;

/** One row on the AI Edit Timeline (planning only; not rendered to video). */
export type EditTimelineSegment = {
  startSec: number;
  endSec: number;
  clipPurpose: string;
  suggestedCutType: string;
  captionText: string;
  pacingInstruction: string;
  soundMusicInstruction: string;
  transitionSuggestion: string;
};

/** Hook / ending windows on the master timeline. */
export type EditTimelineMarker = {
  startSec: number;
  endSec: number;
  label: string;
  note: string;
};

/** Structured edit timeline for the target final length (sessionStorage). */
export type AiEditTimelinePlan = {
  segments: EditTimelineSegment[];
  hookMarker: EditTimelineMarker;
  endingMarker: EditTimelineMarker;
};

/** Creatr video understanding layer — used before AI Director Plan. */
export const VIDEO_CONTENT_TYPE_IDS = [
  "cinematic",
  "vlog",
  "travel",
  "documentary",
  "talking head",
  "gym/fitness",
  "food",
  "product",
  "lifestyle",
  "comedy/skit",
  "educational",
  "unknown",
] as const;

export type VideoContentType = (typeof VIDEO_CONTENT_TYPE_IDS)[number];

export type VideoAnalysis = {
  contentType: VideoContentType;
  /** 0–1 */
  confidence: number;
  explanation: string;
  visualNotes: string;
  audioTranscriptNotes: string;
  recommendedEditStyle: string;
  /** Heuristic attention / viral-structure snapshot (optional; from analyze-video or client). */
  psychology?: import("@/lib/psychology/viral-intelligence").ViralPsychologySnapshot;
};

export const VIDEO_CONTENT_TYPE_LABELS: Record<VideoContentType, string> = {
  cinematic: "Cinematic",
  vlog: "Vlog",
  travel: "Travel",
  documentary: "Documentary",
  "talking head": "Talking head",
  "gym/fitness": "Gym / fitness",
  food: "Food",
  product: "Product",
  lifestyle: "Lifestyle",
  "comedy/skit": "Comedy / skit",
  educational: "Educational",
  unknown: "Unknown",
};

/** Timed lines from Whisper `verbose_json` (seconds). */
export type TranscriptSegment = {
  start: number;
  end: number;
  text: string;
};

export type ProjectBrief = {
  id: string;
  createdAt: string;
  editingPrompt: string;
  platform: BriefPlatform;
  style: BriefStyle;
  mood: BriefMood;
  lengthSec: BriefLengthSec;
  /** Edit style preset — drives analysis, director, timeline, and render tuning. */
  editStylePreset: EditStylePresetId;
  /** Supabase Storage object paths (bucket `videos`, relative keys). */
  videoStoragePaths: string[];
  /**
   * When present, maps each proxy path in `videoStoragePaths` to an optional full-quality upload
   * for the same clip (future high-bitrate render). Keys should be proxy paths you pass to AI APIs.
   */
  videoOriginalByProxyPath?: Record<string, string> | null;
  /**
   * When set, timeline render uses this MP4 (e.g. server-normalized H.264/AAC) as the primary source
   * instead of the first entry in `videoStoragePaths`. Original fallback still keys off the proxy path.
   */
  videoRenderConvertedPath?: string | null;
  /** Full transcript from Whisper (first source clip). */
  transcript?: string | null;
  /** ISO timestamp when transcription finished. */
  transcribedAt?: string | null;
  /** Whisper-detected language code, when available. */
  transcriptLanguage?: string | null;
  /** e.g. whisper-1 */
  transcriptModel?: string | null;
  /** Object path that was sent to Whisper. */
  transcriptSourcePath?: string | null;
  transcriptSegments?: TranscriptSegment[] | null;
  /** Populated when transcription fails (user-visible). */
  transcriptError?: string | null;
  /** OpenAI-generated director plan (preview page). */
  aiDirectorPlan?: AiDirectorPlan | null;
  aiDirectorPlanGeneratedAt?: string | null;
  aiDirectorPlanModel?: string | null;
  /** Server-side video understanding (OpenAI + optional frame samples). */
  videoAnalysis?: VideoAnalysis | null;
  videoAnalysisGeneratedAt?: string | null;
  videoAnalysisModel?: string | null;
  /** Storage path analyzed (typically first clip in brief). */
  videoAnalysisSourcePath?: string | null;
  /** e.g. "4" — how many frames were sent to the model. */
  videoAnalysisFrameCount?: number | null;
  /** OpenAI-generated beat-by-beat edit timeline (preview). */
  aiEditTimelinePlan?: AiEditTimelinePlan | null;
  aiEditTimelineGeneratedAt?: string | null;
  aiEditTimelineModel?: string | null;
  /** Latest FFmpeg render stored in `rendered-videos` (object path). */
  lastRenderStoragePath?: string | null;
  lastRenderBucket?: string | null;
  lastRenderGeneratedAt?: string | null;
  /** Public audio library — one background track id (see `src/lib/audio/public-catalog.ts`), or null. */
  audioLibraryMusicId?: string | null;
  /** Public audio library — multiple SFX ids from the catalog. */
  audioLibrarySfxIds?: string[];
  /** User-chosen hook line (from psychology/director options); drives timeline + first-caption burn-in. */
  selectedHookLine?: string | null;
  /** Creator Control Panel — caption/audio/render tuning for FFmpeg. */
  creatorRenderControls?: CreatorRenderControls | null;
};

export const PLATFORM_OPTIONS: { id: BriefPlatform; label: string }[] = [
  { id: "tiktok", label: "TikTok" },
  { id: "instagram_reels", label: "Instagram Reels" },
  { id: "youtube_shorts", label: "YouTube Shorts" },
];

export const STYLE_OPTIONS: { id: BriefStyle; label: string }[] = [
  { id: "cinematic", label: "Cinematic" },
  { id: "fast-paced", label: "Fast-paced" },
  { id: "documentary", label: "Documentary" },
  { id: "luxury", label: "Luxury" },
  { id: "vlog", label: "Vlog" },
];

export const MOOD_OPTIONS: { id: BriefMood; label: string }[] = [
  { id: "emotional", label: "Emotional" },
  { id: "energetic", label: "Energetic" },
  { id: "clean", label: "Clean" },
  { id: "dramatic", label: "Dramatic" },
];

export const LENGTH_OPTIONS: { id: BriefLengthSec; label: string }[] = [
  { id: 15, label: "15s" },
  { id: 30, label: "30s" },
  { id: 60, label: "60s" },
];

/** Parse Whisper-style transcript lines from API JSON (shared by routes). */
export function parseTranscriptSegments(raw: unknown): TranscriptSegment[] | null {
  if (!Array.isArray(raw)) return null;
  const out: TranscriptSegment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const start = typeof o.start === "number" ? o.start : Number(o.start);
    const end = typeof o.end === "number" ? o.end : Number(o.end);
    const text = typeof o.text === "string" ? o.text : "";
    if (!Number.isFinite(start) || !Number.isFinite(end) || !text.trim()) continue;
    out.push({ start, end, text: text.trim() });
  }
  return out.length ? out : null;
}

function safeJsonParse<T>(raw: string | null): T | null {
  if (raw == null || raw === "") return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writePendingVideoPaths(paths: string[]): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(STORAGE_PENDING_VIDEO_PATHS, JSON.stringify(paths));
}

export function writePendingOriginalByProxy(map: Record<string, string>): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(STORAGE_PENDING_ORIGINAL_BY_PROXY, JSON.stringify(map));
}

export function readPendingVideoPaths(): string[] | null {
  if (typeof window === "undefined") return null;
  const parsed = safeJsonParse<string[]>(sessionStorage.getItem(STORAGE_PENDING_VIDEO_PATHS));
  if (!Array.isArray(parsed)) return null;
  return parsed.filter((p) => typeof p === "string" && p.length > 0);
}

export function readPendingOriginalByProxy(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const parsed = safeJsonParse<Record<string, unknown>>(sessionStorage.getItem(STORAGE_PENDING_ORIGINAL_BY_PROXY));
  if (!parsed || typeof parsed !== "object") return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof k === "string" && k.length > 0 && typeof v === "string" && v.length > 0) out[k] = v;
  }
  return out;
}

export function clearPendingVideoPaths(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(STORAGE_PENDING_VIDEO_PATHS);
  sessionStorage.removeItem(STORAGE_PENDING_ORIGINAL_BY_PROXY);
}

/** Reset upload page React state (queue, library UI). Does not delete Supabase objects. */
export function resetUploadWorkspaceUi(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(UPLOAD_WORKSPACE_RESET_EVENT));
}

/**
 * Clears client session project state for a fresh demo (brief, pending uploads map, render prefs).
 */
export function clearProjectSession(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(STORAGE_PROJECT_BRIEF);
    sessionStorage.removeItem(STORAGE_ACTIVE_PROJECT_ID);
    sessionStorage.removeItem(STORAGE_PENDING_VIDEO_PATHS);
    sessionStorage.removeItem(STORAGE_PENDING_ORIGINAL_BY_PROXY);
    sessionStorage.removeItem(STORAGE_PREVIEW_RENDER_MODE);
    sessionStorage.removeItem(STORAGE_MVP_DOWNLOADED_AT);
    sessionStorage.removeItem("creatr:previewRenderMode");
    resetUploadWorkspaceUi();
    window.dispatchEvent(new Event("creatr-mvp-refresh"));
  } catch {
    /* ignore */
  }
}

export function readActiveProjectId(): string | null {
  if (typeof window === "undefined") return null;
  const id = sessionStorage.getItem(STORAGE_ACTIVE_PROJECT_ID)?.trim();
  return id && id.length > 0 ? id : null;
}

export function writeActiveProjectId(projectId: string): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(STORAGE_ACTIVE_PROJECT_ID, projectId);
}

export function readTrackedRenderProjectId(): string | null {
  if (typeof window === "undefined") return null;
  const id = sessionStorage.getItem(STORAGE_TRACKED_RENDER_PROJECT)?.trim();
  return id && id.length > 0 ? id : null;
}

export function writeTrackedRenderProjectId(projectId: string): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(STORAGE_TRACKED_RENDER_PROJECT, projectId);
}

export function clearTrackedRenderProjectId(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(STORAGE_TRACKED_RENDER_PROJECT);
}

/** Hydrate session from a loaded project brief (open project flow). */
export function applyProjectBriefToSession(brief: ProjectBrief): void {
  if (typeof window === "undefined") return;
  writeActiveProjectId(brief.id);
  sessionStorage.setItem(STORAGE_PROJECT_BRIEF, JSON.stringify(brief));
  if (brief.videoStoragePaths.length > 0) {
    writePendingVideoPaths(brief.videoStoragePaths);
    if (brief.videoOriginalByProxyPath && Object.keys(brief.videoOriginalByProxyPath).length > 0) {
      writePendingOriginalByProxy(brief.videoOriginalByProxyPath);
    } else {
      sessionStorage.removeItem(STORAGE_PENDING_ORIGINAL_BY_PROXY);
    }
  } else {
    clearPendingVideoPaths();
  }
  window.dispatchEvent(new Event("creatr-mvp-refresh"));
}

export function markMvpDownloadComplete(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(STORAGE_MVP_DOWNLOADED_AT, new Date().toISOString());
    window.dispatchEvent(new Event("creatr-mvp-refresh"));
  } catch {
    /* ignore */
  }
}

export function readMvpDownloadComplete(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(sessionStorage.getItem(STORAGE_MVP_DOWNLOADED_AT)?.trim());
  } catch {
    return false;
  }
}

export function saveProjectBrief(brief: ProjectBrief): void {
  if (typeof window === "undefined") return;
  try {
    const activeId = readActiveProjectId();
    const normalized: ProjectBrief = {
      ...brief,
      id: activeId ?? brief.id,
    };
    if (activeId) writeActiveProjectId(activeId);
    sessionStorage.setItem(STORAGE_PROJECT_BRIEF, JSON.stringify(normalized));
    window.dispatchEvent(new Event("creatr-mvp-refresh"));
    const projectId = readActiveProjectId();
    if (projectId) {
      void import("@/lib/supabase/client")
        .then(({ createClient }) => {
          queuePersistProjectBrief(createClient(), projectId, normalized);
        })
        .catch(() => {
          /* Supabase unavailable — sessionStorage fallback only */
        });
    }
  } catch {
    /* ignore */
  }
}

/** Merge fields into the current brief (client-only). Returns the merged brief or null if none exists. */
export function mergeProjectBrief(partial: Partial<ProjectBrief>): ProjectBrief | null {
  if (typeof window === "undefined") return null;
  const cur = readProjectBrief();
  if (!cur) return null;
  const next: ProjectBrief = { ...cur, ...partial };
  saveProjectBrief(next);
  return next;
}

export function readProjectBrief(): ProjectBrief | null {
  if (typeof window === "undefined") return null;
  const raw = sessionStorage.getItem(STORAGE_PROJECT_BRIEF);
  const parsed = safeJsonParse<unknown>(raw);
  const brief = normalizeProjectBrief(parsed);
  if (!brief) return null;
  const activeId = readActiveProjectId();
  if (activeId) return { ...brief, id: activeId };
  return brief;
}

export { normalizeProjectBrief } from "./brief-normalize";

export { parseVideoAnalysis } from "./parse-video-analysis";
export type { CreatorRenderControls, CreatorRenderIntensityId } from "./creator-render-controls";
export { coerceCreatorRenderControls, DEFAULT_CREATOR_RENDER_CONTROLS, mergeCreatorRenderControls } from "./creator-render-controls";
