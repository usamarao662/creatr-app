/**
 * Server-only: orchestrates transcribe → analyze → director → timeline → render
 * using the same libraries as the individual API routes.
 */

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";

import { sanitizeMusicIdForRender, sanitizeSfxIdsForRender } from "@/lib/audio/public-catalog";
import { prepareAudioForWhisper } from "@/lib/ai/ffmpeg-audio-for-whisper";
import { extractVideoFramesForAnalysis } from "@/lib/ai/extract-video-frames";
import { generateDirectorPlanWithOpenAI } from "@/lib/ai/director-plan";
import { coerceTimeline, generateEditTimelineWithOpenAI } from "@/lib/ai/edit-timeline-plan";
import { analyzeVideoWithOpenAI } from "@/lib/ai/video-analysis";
import { transcribeWithWhisper } from "@/lib/ai/whisper-transcribe";
import type { BriefLengthSec, ProjectBrief, TranscriptSegment } from "@/lib/project/brief";
import { coerceCreatorRenderControls } from "@/lib/project/brief";
import { DEFAULT_EDIT_STYLE_PRESET, isEditStylePresetId } from "@/lib/project/edit-style-presets";
import { renderTimelineToMp4 } from "@/lib/render/timeline-ffmpeg";
import { RENDERED_VIDEOS_BUCKET, VIDEO_BUCKET } from "@/lib/storage/constants";
import { buildUserRenderObjectPath } from "@/lib/storage/render-paths";

import { applyAgentGoalHeuristics } from "@/lib/agent/agent-goal-heuristics";
import { runAgentSafeStorageExport } from "@/lib/agent/run-agent-safe-storage-export";
import {
  bindProjectRenderProgress,
  setProjectRenderCompleted,
  setProjectRenderFailed,
  setProjectRenderQueued,
} from "@/lib/project/render-queue";
import type { RenderFailureDiagnosticsPayload } from "@/lib/render/render-failure-diagnostics";

export type AgentStepId = "validate" | "transcribe" | "analyze" | "director" | "timeline" | "render";

export type AgentForceFlags = Partial<Record<AgentStepId, boolean>>;

export type AgentWorkflowOptions = {
  goal: string;
  includePlaceholderMusic: boolean;
  force?: AgentForceFlags;
  /** Default `safe` — matches Preview Safe Render (no AI Edit Timeline required). */
  renderMode?: "safe" | "ai_timeline";
  /** When set, mirror render progress to `projects.render_*` for polling. */
  projectId?: string;
};

export type AgentProgressEvent =
  | { type: "step"; id: AgentStepId; status: "running" | "skipped" | "done" | "failed"; detail?: string }
  | { type: "brief_patch"; patch: Partial<ProjectBrief> }
  | { type: "render_progress"; stage?: string; detail?: string }
  | { type: "done"; lastRenderStoragePath: string | null; lastRenderBucket: string | null; generatedAt: string | null }
  | { type: "fatal"; message: string; diagnostics?: RenderFailureDiagnosticsPayload };

const MAX_VIDEO_BYTES = 450 * 1024 * 1024;
const MAX_SEGMENTS = 80;

const LENGTHS = new Set<BriefLengthSec>([15, 30, 60]);

function isSafeUserVideoPath(objectPath: string, userId: string): boolean {
  if (!objectPath || objectPath.includes("..") || objectPath.includes("\\") || objectPath.startsWith("/")) return false;
  const parts = objectPath.split("/").filter(Boolean);
  if (parts.length < 2) return false;
  return parts[0] === userId;
}

function emit(send: (e: AgentProgressEvent) => void, e: AgentProgressEvent) {
  send(e);
}

function hasUsableTranscript(b: ProjectBrief, storagePath: string): boolean {
  const text = typeof b.transcript === "string" ? b.transcript.trim() : "";
  const segs = b.transcriptSegments?.length ?? 0;
  const pathOk = b.transcriptSourcePath === storagePath;
  return text.length > 0 && segs > 0 && pathOk;
}

function hasAnalysisForClip(b: ProjectBrief, storagePath: string): boolean {
  return Boolean(b.videoAnalysis && b.videoAnalysisSourcePath === storagePath);
}

export async function runVideoAgentWorkflow(
  supabase: SupabaseClient,
  userId: string,
  initialBrief: ProjectBrief,
  options: AgentWorkflowOptions,
  send: (e: AgentProgressEvent) => void,
): Promise<void> {
  const force = options.force ?? {};
  let brief: ProjectBrief = applyAgentGoalHeuristics(options.goal, initialBrief);
  emit(send, { type: "brief_patch", patch: { ...diffBrief(initialBrief, brief) } });

  const storagePath = brief.videoStoragePaths[0]?.trim() ?? "";

  try {
    emit(send, { type: "step", id: "validate", status: "running", detail: "Checking project" });
    if (!storagePath) {
      emit(send, { type: "step", id: "validate", status: "failed", detail: "No video in brief." });
      emit(send, { type: "fatal", message: "Add a source clip to the project before running the agent." });
      return;
    }
    if (!isSafeUserVideoPath(storagePath, userId)) {
      emit(send, { type: "step", id: "validate", status: "failed", detail: "Invalid storage path." });
      emit(send, { type: "fatal", message: "Video path must be in your account folder." });
      return;
    }
    emit(send, { type: "step", id: "validate", status: "done" });

    // --- Transcribe ---
    const runTranscribe = Boolean(force.transcribe || !hasUsableTranscript(brief, storagePath));
    if (!runTranscribe) {
      emit(send, { type: "step", id: "transcribe", status: "skipped", detail: "Transcript already present" });
    } else {
      emit(send, { type: "step", id: "transcribe", status: "running", detail: "Transcribing audio" });
      const { data: blob, error: dlError } = await supabase.storage.from(VIDEO_BUCKET).download(storagePath);
      if (dlError || !blob) {
        emit(send, { type: "step", id: "transcribe", status: "failed", detail: dlError?.message ?? "Download failed" });
        emit(send, { type: "fatal", message: dlError?.message ?? "Could not download video for transcription." });
        return;
      }
      const filename = storagePath.split("/").pop() || "clip.mp4";
      const rawBuffer = Buffer.from(await blob.arrayBuffer());
      const prepared = await prepareAudioForWhisper({ inputBuffer: rawBuffer, originalFilename: filename });
      const result = await transcribeWithWhisper({ file: prepared.blob, filename: prepared.filename });
      const transcribedAt = new Date().toISOString();
      const patch: Partial<ProjectBrief> = {
        transcript: result.text,
        transcriptSegments: result.segments,
        transcriptLanguage: result.language,
        transcriptModel: "whisper-1",
        transcriptSourcePath: storagePath,
        transcribedAt,
        transcriptError: null,
      };
      brief = { ...brief, ...patch };
      emit(send, { type: "brief_patch", patch });
      emit(send, { type: "step", id: "transcribe", status: "done" });
    }

    // --- Analyze ---
    const runAnalyze = Boolean(force.analyze || !hasAnalysisForClip(brief, storagePath));
    if (!runAnalyze) {
      emit(send, { type: "step", id: "analyze", status: "skipped", detail: "Analysis already present" });
    } else {
      emit(send, { type: "step", id: "analyze", status: "running", detail: "Analyzing video" });
      const { data: blob, error: dlError } = await supabase.storage.from(VIDEO_BUCKET).download(storagePath);
      if (dlError || !blob) {
        emit(send, { type: "step", id: "analyze", status: "failed", detail: dlError?.message ?? "Download failed" });
        emit(send, { type: "fatal", message: dlError?.message ?? "Could not download video for analysis." });
        return;
      }
      const buf = Buffer.from(await blob.arrayBuffer());
      if (buf.length > MAX_VIDEO_BYTES) {
        const msg = `Video is too large (max ${Math.round(MAX_VIDEO_BYTES / (1024 * 1024))} MB).`;
        emit(send, { type: "step", id: "analyze", status: "failed", detail: msg });
        emit(send, { type: "fatal", message: msg });
        return;
      }
      const filename = storagePath.split("/").pop() || "clip.mp4";
      let frames: { jpegBase64: string; timeLabel: string }[] = [];
      let durationSec: number | null = null;
      let width: number | null = null;
      let height: number | null = null;
      let metadataSummary = `filename ${filename}`;
      try {
        const extracted = await extractVideoFramesForAnalysis({ inputBuffer: buf, originalFilename: filename });
        frames = extracted.frames.map((f) => ({ jpegBase64: f.jpegBase64, timeLabel: f.timeLabel }));
        durationSec = extracted.durationSec;
        width = extracted.width;
        height = extracted.height;
        metadataSummary = extracted.metadataSummary;
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Frame extraction failed.";
        metadataSummary = `${metadataSummary} · frame extraction failed (${msg}) — classifying from transcript/prompt/metadata only.`;
      }
      const { analysis, model } = await analyzeVideoWithOpenAI({
        editingPrompt: brief.editingPrompt,
        editStylePreset: isEditStylePresetId(brief.editStylePreset) ? brief.editStylePreset : DEFAULT_EDIT_STYLE_PRESET,
        briefStyle: brief.style,
        transcript: brief.transcript ?? null,
        transcriptSegments: brief.transcriptSegments ?? null,
        storagePath,
        metadataSummary,
        durationSec,
        width,
        height,
        frames,
      });
      const generatedAt = new Date().toISOString();
      const patch: Partial<ProjectBrief> = {
        videoAnalysis: analysis,
        videoAnalysisGeneratedAt: generatedAt,
        videoAnalysisModel: model,
        videoAnalysisSourcePath: storagePath,
        videoAnalysisFrameCount: frames.length,
      };
      brief = { ...brief, ...patch };
      emit(send, { type: "brief_patch", patch });
      emit(send, { type: "step", id: "analyze", status: "done" });
    }

    // --- Director ---
    const runDirector = Boolean(force.director || !brief.aiDirectorPlan);
    if (!runDirector) {
      emit(send, { type: "step", id: "director", status: "skipped", detail: "Director plan already present" });
    } else {
      emit(send, { type: "step", id: "director", status: "running", detail: "AI Director plan" });
      const { plan, model } = await generateDirectorPlanWithOpenAI({
        editingPrompt: brief.editingPrompt,
        editStylePreset: isEditStylePresetId(brief.editStylePreset) ? brief.editStylePreset : DEFAULT_EDIT_STYLE_PRESET,
        platform: brief.platform,
        style: brief.style,
        mood: brief.mood,
        lengthSec: brief.lengthSec,
        transcript: brief.transcript ?? null,
        transcriptSegments: brief.transcriptSegments ?? null,
        videoAnalysis: brief.videoAnalysis ?? null,
        audioLibraryMusicId: brief.audioLibraryMusicId ?? null,
        audioLibrarySfxIds: brief.audioLibrarySfxIds ?? [],
      });
      const generatedAt = new Date().toISOString();
      const patch: Partial<ProjectBrief> = {
        aiDirectorPlan: plan,
        aiDirectorPlanGeneratedAt: generatedAt,
        aiDirectorPlanModel: model,
      };
      brief = { ...brief, ...patch };
      emit(send, { type: "brief_patch", patch });
      emit(send, { type: "step", id: "director", status: "done" });
    }

    // --- Timeline (AI Timeline Render only; Safe Render skips this step) ---
    const agentRenderMode: "safe" | "ai_timeline" = options.renderMode === "ai_timeline" ? "ai_timeline" : "safe";
    const runTimeline =
      agentRenderMode === "ai_timeline" && Boolean(force.timeline || !brief.aiEditTimelinePlan);
    if (agentRenderMode === "safe") {
      emit(send, { type: "step", id: "timeline", status: "skipped", detail: "Not used for Safe Render" });
    } else if (!runTimeline) {
      emit(send, { type: "step", id: "timeline", status: "skipped", detail: "Timeline already present" });
    } else {
      emit(send, { type: "step", id: "timeline", status: "running", detail: "AI Edit Timeline" });
      const { timeline, model } = await generateEditTimelineWithOpenAI({
        editingPrompt: brief.editingPrompt,
        editStylePreset: isEditStylePresetId(brief.editStylePreset) ? brief.editStylePreset : DEFAULT_EDIT_STYLE_PRESET,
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
      });
      const generatedAt = new Date().toISOString();
      const patch: Partial<ProjectBrief> = {
        aiEditTimelinePlan: timeline,
        aiEditTimelineGeneratedAt: generatedAt,
        aiEditTimelineModel: model,
      };
      brief = { ...brief, ...patch };
      emit(send, { type: "brief_patch", patch });
      emit(send, { type: "step", id: "timeline", status: "done" });
    }

    // --- Render ---
    const runRender = Boolean(force.render || !brief.lastRenderStoragePath);
    if (!runRender) {
      emit(send, { type: "step", id: "render", status: "skipped", detail: "Render already exists (use force to re-render)" });
      emit(send, {
        type: "done",
        lastRenderStoragePath: brief.lastRenderStoragePath ?? null,
        lastRenderBucket: brief.lastRenderBucket ?? RENDERED_VIDEOS_BUCKET,
        generatedAt: brief.lastRenderGeneratedAt ?? null,
      });
      return;
    }

    emit(send, { type: "step", id: "render", status: "running", detail: "FFmpeg render" });
    const renderProjectId = options.projectId?.trim() || brief.id?.trim() || null;
    if (renderProjectId) {
      await setProjectRenderQueued(supabase, renderProjectId, "Video Agent export…");
    }
    const emitRenderProgress = (p: { stage: string; detail?: string }) => {
      emit(send, { type: "render_progress", stage: p.stage, detail: p.detail });
    };
    const onRenderProgress = bindProjectRenderProgress(supabase, renderProjectId, emitRenderProgress);

    if (!LENGTHS.has(brief.lengthSec)) {
      emit(send, { type: "step", id: "render", status: "failed", detail: "Invalid length" });
      emit(send, { type: "fatal", message: "Invalid target length on brief." });
      return;
    }

    const editStylePreset = isEditStylePresetId(brief.editStylePreset) ? brief.editStylePreset : DEFAULT_EDIT_STYLE_PRESET;
    const audioMusicId = sanitizeMusicIdForRender(brief.audioLibraryMusicId);
    const audioSfxIds = sanitizeSfxIdsForRender(brief.audioLibrarySfxIds);
    const transcriptSegments: TranscriptSegment[] | null = brief.transcriptSegments ?? null;
    const editingPrompt = brief.editingPrompt.trim();

    if (agentRenderMode === "safe") {
      onRenderProgress({
        stage: "preparing_video",
        detail: "Safe Render (default) — same pipeline as Preview…",
      });
      const safeResult = await runAgentSafeStorageExport({
        supabase,
        userId,
        brief,
        lengthSec: brief.lengthSec,
        editStylePreset,
        transcriptSegments,
        onProgress: onRenderProgress,
      });

      if (!safeResult.ok) {
        if (renderProjectId) await setProjectRenderFailed(supabase, renderProjectId, safeResult.message);
        emit(send, {
          type: "step",
          id: "render",
          status: "failed",
          detail: safeResult.message.slice(0, 240),
        });
        emit(send, {
          type: "fatal",
          message: safeResult.message,
          diagnostics: safeResult.diagnostics,
        });
        return;
      }

      try {
        onRenderProgress({ stage: "uploading_export", detail: "Uploading final render…" });
        const outKey = buildUserRenderObjectPath(userId, "timeline");
        const { error: upError } = await supabase.storage.from(RENDERED_VIDEOS_BUCKET).upload(outKey, safeResult.mp4, {
          contentType: "video/mp4",
          cacheControl: "3600",
          upsert: false,
        });
        if (upError) {
          if (renderProjectId) await setProjectRenderFailed(supabase, renderProjectId, upError.message);
          emit(send, { type: "step", id: "render", status: "failed", detail: upError.message });
          emit(send, { type: "fatal", message: upError.message });
          return;
        }
        const generatedAt = new Date().toISOString();
        const patch: Partial<ProjectBrief> = {
          lastRenderStoragePath: outKey,
          lastRenderBucket: RENDERED_VIDEOS_BUCKET,
          lastRenderGeneratedAt: generatedAt,
        };
        brief = { ...brief, ...patch };
        if (renderProjectId) {
          await setProjectRenderCompleted(supabase, renderProjectId, outKey, patch);
        }
        emit(send, { type: "brief_patch", patch });
        emit(send, { type: "step", id: "render", status: "done" });
        emit(send, { type: "done", lastRenderStoragePath: outKey, lastRenderBucket: RENDERED_VIDEOS_BUCKET, generatedAt });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Render failed.";
        if (renderProjectId) await setProjectRenderFailed(supabase, renderProjectId, msg);
        emit(send, { type: "step", id: "render", status: "failed", detail: msg });
        emit(send, { type: "fatal", message: msg });
      }
      return;
    }

    const timeline = coerceTimeline(brief.aiEditTimelinePlan, brief.lengthSec);
    if (!timeline || timeline.segments.length === 0) {
      emit(send, { type: "step", id: "render", status: "failed", detail: "No timeline" });
      emit(send, {
        type: "fatal",
        message: "AI Edit Timeline is missing or invalid. Enable “Use AI Timeline Render” and re-run, or generate a timeline on Preview first.",
      });
      return;
    }
    if (timeline.segments.length > MAX_SEGMENTS) {
      emit(send, { type: "step", id: "render", status: "failed", detail: "Too many segments" });
      emit(send, { type: "fatal", message: `Timeline has too many segments (max ${MAX_SEGMENTS}).` });
      return;
    }

    let workDir = "";
    try {
      const { data: blob, error: dlError } = await supabase.storage.from(VIDEO_BUCKET).download(storagePath);
      if (dlError || !blob) {
        emit(send, { type: "step", id: "render", status: "failed", detail: dlError?.message ?? "Download failed" });
        emit(send, { type: "fatal", message: dlError?.message ?? "Could not download source for render." });
        return;
      }
      workDir = await fs.mkdtemp(path.join(os.tmpdir(), "creatr-agent-render-"));
      const ext = path.extname(storagePath) || ".mp4";
      const srcPath = path.join(workDir, `source${ext}`);
      await fs.writeFile(srcPath, Buffer.from(await blob.arrayBuffer()));

      const { outputPath } = await renderTimelineToMp4({
        workDir,
        sourcePath: srcPath,
        timeline,
        lengthSec: brief.lengthSec,
        editStylePreset,
        includePlaceholderMusic: options.includePlaceholderMusic,
        audioMusicId,
        audioSfxIds,
        projectRoot: process.cwd(),
        transcriptSegments: transcriptSegments ?? undefined,
        editingPrompt: editingPrompt || undefined,
        aiDirectorPlan: brief.aiDirectorPlan ?? undefined,
        videoAnalysis: brief.videoAnalysis ?? undefined,
        selectedHookLine: brief.selectedHookLine ?? undefined,
        creatorRenderControls: coerceCreatorRenderControls(brief.creatorRenderControls ?? undefined),
        onProgress: onRenderProgress,
      });

      onRenderProgress({ stage: "uploading", detail: "Uploading final render" });
      const outKey = buildUserRenderObjectPath(userId, "timeline");
      const bytes = await fs.readFile(outputPath);
      const { error: upError } = await supabase.storage.from(RENDERED_VIDEOS_BUCKET).upload(outKey, bytes, {
        contentType: "video/mp4",
        cacheControl: "3600",
        upsert: false,
      });
      if (upError) {
        if (renderProjectId) await setProjectRenderFailed(supabase, renderProjectId, upError.message);
        emit(send, { type: "step", id: "render", status: "failed", detail: upError.message });
        emit(send, { type: "fatal", message: upError.message });
        return;
      }
      const generatedAt = new Date().toISOString();
      const patch: Partial<ProjectBrief> = {
        lastRenderStoragePath: outKey,
        lastRenderBucket: RENDERED_VIDEOS_BUCKET,
        lastRenderGeneratedAt: generatedAt,
      };
      brief = { ...brief, ...patch };
      if (renderProjectId) {
        await setProjectRenderCompleted(supabase, renderProjectId, outKey, patch);
      }
      emit(send, { type: "brief_patch", patch });
      emit(send, { type: "step", id: "render", status: "done" });
      emit(send, { type: "done", lastRenderStoragePath: outKey, lastRenderBucket: RENDERED_VIDEOS_BUCKET, generatedAt });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Render failed.";
      emit(send, { type: "step", id: "render", status: "failed", detail: msg });
      emit(send, { type: "fatal", message: msg });
    } finally {
      if (workDir) await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Agent workflow failed.";
    emit(send, { type: "fatal", message: msg });
  }
}

/** Shallow diff of keys changed by heuristics (for first client patch). */
function diffBrief(before: ProjectBrief, after: ProjectBrief): Partial<ProjectBrief> {
  const keys = [
    "editingPrompt",
    "platform",
    "lengthSec",
    "editStylePreset",
    "style",
    "mood",
    "audioLibraryMusicId",
  ] as const;
  const out: Partial<ProjectBrief> = {};
  for (const k of keys) {
    if (before[k] !== after[k]) (out as Record<string, unknown>)[k] = after[k];
  }
  return out;
}
