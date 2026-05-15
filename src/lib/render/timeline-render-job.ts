/**
 * Server-only: timeline render execution (safe + advanced). Used by SSE route and detached `after()` jobs.
 */

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { AiDirectorPlan, AiEditTimelinePlan, BriefLengthSec, CreatorRenderControls, TranscriptSegment, VideoAnalysis } from "@/lib/project/brief";
import type { EditStylePresetId } from "@/lib/project/edit-style-presets";
import {
  bindProjectRenderProgress,
  setProjectRenderCompleted,
  setProjectRenderFailed,
  setProjectRenderQueued,
} from "@/lib/project/render-queue";
import {
  buildSuggestedFix,
  enrichAttemptDiagnostics,
  type RenderFailureAttemptDiagnostics,
  type RenderFailureDiagnosticsPayload,
  type RenderSessionDiagnostics,
} from "@/lib/render/render-failure-diagnostics";
import { isRenderProbeError } from "@/lib/render/render-probe-error";
import { renderSimpleSafeFallbackMp4 } from "@/lib/render/render-simple-safe";
import { prepareRenderIntermediate, RenderNormalizeError, type RenderIntermediateResult } from "@/lib/render/render-source-prep";
import { runSafeStorageRender } from "@/lib/render/run-safe-storage-render";
import { buildSafeAttemptPathsFromRenderBody } from "@/lib/render/safe-render-sources";
import { RENDER_SOURCE_DURATION_ERROR, renderTimelineToMp4, resolveFfmpegPath } from "@/lib/render/timeline-ffmpeg";
import { RENDERED_VIDEOS_BUCKET, VIDEO_BUCKET } from "@/lib/storage/constants";
import { buildUserRenderObjectPath } from "@/lib/storage/render-paths";

const RENDER_BOTH_SOURCES_FAILED =
  "This video could not be processed. Please re-upload as MP4.";

export type TimelineRenderMode = "safe" | "ai_timeline" | "experimental";

export type TimelineRenderJobParams = {
  supabase: SupabaseClient;
  userId: string;
  projectId?: string | null;
  storagePath: string;
  fallbackStoragePath: string;
  clientProxyPathHint?: string;
  lengthSec: BriefLengthSec;
  renderMode: TimelineRenderMode;
  editStylePreset: EditStylePresetId;
  transcriptSegments: TranscriptSegment[] | null;
  timeline: AiEditTimelinePlan | null;
  includePlaceholderMusic: boolean;
  audioMusicId: string | null;
  audioSfxIds: string[];
  editingPrompt: string;
  aiDirectorPlan?: AiDirectorPlan;
  videoAnalysis?: VideoAnalysis | null;
  selectedHookLine?: string;
  creatorRenderControls: CreatorRenderControls;
};

export type TimelineRenderSinkEvent =
  | { type: "progress"; stage: string; detail?: string }
  | { type: "complete"; storagePath: string; bucket: string; generatedAt: string }
  | { type: "error"; message: string; diagnostics?: RenderFailureDiagnosticsPayload };

export type TimelineRenderSink = (event: TimelineRenderSinkEvent) => void;

function isPrimarySourceRecoverableFailure(message: string): boolean {
  if (message === RENDER_SOURCE_DURATION_ERROR) return true;
  if (message.includes("This file could not be processed")) return true;
  if (message.includes("Could not read source duration")) return true;
  return false;
}

function isPrimaryDownloadFailure(message: string): boolean {
  return message.includes("Could not download source video");
}

class RenderAttemptFailedError extends Error {
  readonly attempt: RenderFailureAttemptDiagnostics;
  constructor(message: string, attempt: RenderFailureAttemptDiagnostics) {
    super(message);
    this.name = "RenderAttemptFailedError";
    this.attempt = attempt;
  }
}

function isRenderAttemptFailedError(e: unknown): e is RenderAttemptFailedError {
  return e instanceof RenderAttemptFailedError;
}

function finalizeDiagnostics(
  attempts: RenderFailureAttemptDiagnostics[],
  session?: RenderSessionDiagnostics,
): RenderFailureDiagnosticsPayload {
  const enriched = attempts.map((a) => enrichAttemptDiagnostics(a));
  const out: RenderFailureDiagnosticsPayload = {
    attempts: enriched,
    suggestedFix: buildSuggestedFix(enriched, session ?? null),
  };
  if (session) out.session = session;
  return out;
}

export async function executeTimelineRenderJob(
  params: TimelineRenderJobParams,
  sink: TimelineRenderSink,
): Promise<void> {
  const {
    supabase,
    userId,
    projectId,
    storagePath,
    fallbackStoragePath,
    clientProxyPathHint,
    lengthSec,
    renderMode,
    editStylePreset,
    transcriptSegments,
    timeline,
    includePlaceholderMusic,
    audioMusicId,
    audioSfxIds,
    editingPrompt,
    aiDirectorPlan,
    videoAnalysis,
    selectedHookLine,
    creatorRenderControls,
  } = params;

  if (projectId) {
    await setProjectRenderQueued(supabase, projectId, "Starting export…");
  }

  const emitProgress = (p: { stage: string; detail?: string }) => {
    sink({ type: "progress", ...p });
  };
  const onProgress = bindProjectRenderProgress(supabase, projectId, emitProgress);

  let workDir = "";
  const sessionMeta: RenderSessionDiagnostics = {
    primaryStoragePath: storagePath,
    ...(fallbackStoragePath ? { fallbackStoragePath } : {}),
    ...(clientProxyPathHint ? { clientProxyPathHint } : {}),
    renderMode,
  };

  const fail = async (message: string, diagnostics?: RenderFailureDiagnosticsPayload) => {
    sink({ type: "error", message, diagnostics });
    if (projectId) await setProjectRenderFailed(supabase, projectId, message);
  };

  const mergeFfprobePrep = (
    attempt: RenderFailureAttemptDiagnostics,
    prep: RenderIntermediateResult | null,
  ): RenderFailureAttemptDiagnostics => {
    if (!prep) return attempt;
    return {
      ...attempt,
      ffprobeInputJsonTrunc: prep.rawFfprobe.jsonTruncated,
      ffprobeInputStreamsSummary: prep.rawFfprobe.streamsSummary,
      ffprobeInputFormatDuration:
        prep.rawFfprobe.durationSec > 0 ? String(prep.rawFfprobe.durationSec) : undefined,
      ffprobePreparedJsonTrunc: prep.preparedFfprobe.jsonTruncated,
      ffprobePreparedStreamsSummary: prep.preparedFfprobe.streamsSummary,
      ffprobePreparedFormatDuration:
        prep.preparedFfprobe.durationSec > 0 ? String(prep.preparedFfprobe.durationSec) : undefined,
      normalizeArgvSummary: prep.normalizeArgvSummary,
    };
  };

  const runUpload = async (outputPath: string): Promise<boolean> => {
    onProgress({ stage: "uploading_export", detail: "Uploading export…" });
    const outKey = buildUserRenderObjectPath(userId, "timeline");
    const bytes = await fs.readFile(outputPath);
    const { error: upError } = await supabase.storage.from(RENDERED_VIDEOS_BUCKET).upload(outKey, bytes, {
      contentType: "video/mp4",
      cacheControl: "3600",
      upsert: false,
    });

    if (upError) {
      await fail(
        upError.message,
        finalizeDiagnostics(
          [{ role: "proxy", storagePath, pipelineError: upError.message }],
          sessionMeta,
        ),
      );
      return false;
    }

    const generatedAt = new Date().toISOString();
    onProgress({ stage: "complete", detail: "Export complete" });
    sink({
      type: "complete",
      storagePath: outKey,
      bucket: RENDERED_VIDEOS_BUCKET,
      generatedAt,
    });
    if (projectId) {
      await setProjectRenderCompleted(supabase, projectId, outKey, {
        lastRenderStoragePath: outKey,
        lastRenderBucket: RENDERED_VIDEOS_BUCKET,
        lastRenderGeneratedAt: generatedAt,
      });
    }
    return true;
  };

  try {
    if (renderMode === "safe") {
      const attemptPaths = buildSafeAttemptPathsFromRenderBody({
        storagePath,
        fallbackStoragePath,
        clientProxyPathHint,
        userId,
      });
      const proxyKey = clientProxyPathHint ?? storagePath;
      const convertedPath =
        clientProxyPathHint && storagePath !== clientProxyPathHint ? storagePath : null;

      const safeResult = await runSafeStorageRender({
        supabase,
        logTag: "creatr-render",
        lengthSec,
        editStylePreset,
        transcriptSegments,
        onProgress,
        attemptPaths,
        proxyKey,
        convertedPath,
        originalPath: fallbackStoragePath || null,
        clientProxyPathHint,
      });

      if (!safeResult.ok) {
        await fail(safeResult.message, safeResult.diagnostics);
        return;
      }

      const tmpOut = path.join(os.tmpdir(), `creatr-safe-upload-${Date.now()}.mp4`);
      await fs.writeFile(tmpOut, safeResult.mp4);
      const ok = await runUpload(tmpOut);
      await fs.rm(tmpOut, { force: true }).catch(() => {});
      if (!ok) return;
      return;
    }

    const timelinePlan = timeline!;
    const renderArgs = {
      timeline: timelinePlan,
      lengthSec,
      editStylePreset,
      includePlaceholderMusic,
      audioMusicId,
      audioSfxIds,
      projectRoot: process.cwd(),
      transcriptSegments: transcriptSegments ?? undefined,
      editingPrompt: editingPrompt || undefined,
      aiDirectorPlan: aiDirectorPlan ?? undefined,
      videoAnalysis: videoAnalysis ?? undefined,
      selectedHookLine: selectedHookLine ?? undefined,
      creatorRenderControls,
      onProgress,
    };

    const downloadAndRender = async (
      objectPath: string,
      localBase: string,
      role: RenderFailureAttemptDiagnostics["role"],
    ): Promise<string> => {
      onProgress({ stage: "preparing_clips", detail: "Downloading source" });
      const { data: blob, error: dlError } = await supabase.storage.from(VIDEO_BUCKET).download(objectPath);
      if (dlError || !blob) {
        const base = dlError?.message?.trim() || "Storage download failed";
        const msg = `${base} (Could not download source video.)`;
        throw new RenderAttemptFailedError(msg, {
          role,
          storagePath: objectPath,
          downloadedBytes: 0,
          contentType: "(none)",
          pipelineError: msg,
        });
      }
      const buf = Buffer.from(await blob.arrayBuffer());
      const contentType = blob.type || "(unknown)";
      console.log("[creatr-render] source download", {
        storagePath: objectPath,
        bytes: buf.length,
        contentType,
        session: sessionMeta,
      });
      if (!workDir) {
        workDir = await fs.mkdtemp(path.join(os.tmpdir(), "creatr-render-"));
      }
      const ext = path.extname(objectPath) || ".mp4";
      const srcPath = path.join(workDir, `${localBase}${ext}`);
      const preparedPath = path.join(workDir, `${localBase}-prepared.mp4`);
      await fs.writeFile(srcPath, buf);
      onProgress({ stage: "preparing_clips", detail: "Normalizing source (H.264 / AAC / 30fps)…" });
      const ffmpegBin = resolveFfmpegPath();
      let prep: RenderIntermediateResult;
      try {
        prep = await prepareRenderIntermediate({ inputPath: srcPath, outputPath: preparedPath });
      } catch (pe: unknown) {
        const msg = pe instanceof Error ? pe.message : String(pe);
        const baseAttempt: RenderFailureAttemptDiagnostics = {
          role,
          storagePath: objectPath,
          downloadedBytes: buf.length,
          contentType,
          pipelineError: msg.slice(0, 2000),
          normalizeStderrTail:
            pe instanceof RenderNormalizeError ? pe.stderrTail.slice(-8000) : undefined,
          normalizeArgvSummary: pe instanceof RenderNormalizeError ? pe.argvSummary : undefined,
        };
        console.error("[creatr-render] input normalize failed", { objectPath, err: msg });
        throw new RenderAttemptFailedError(msg, baseAttempt);
      }
      onProgress({ stage: "preparing_clips", detail: "Timeline render…" });
      try {
        const { outputPath } = await renderTimelineToMp4({
          ...renderArgs,
          workDir,
          sourcePath: prep.preparedPath,
        });
        return outputPath;
      } catch (renderErr: unknown) {
        const msg = renderErr instanceof Error ? renderErr.message : String(renderErr);
        let attempt: RenderFailureAttemptDiagnostics = {
          role,
          storagePath: objectPath,
          downloadedBytes: buf.length,
          contentType,
          advancedRenderErrorSummary: msg.slice(0, 4000),
        };
        if (isRenderProbeError(renderErr)) {
          attempt.probeStage = renderErr.probeStage;
          attempt.parsedDuration = renderErr.parsedDuration;
          attempt.probeStderrTail = renderErr.stderrTail.slice(-6000);
        } else {
          attempt.pipelineError = msg.slice(0, 2000);
        }
        attempt = mergeFfprobePrep(attempt, prep);
        onProgress({
          stage: "exporting",
          detail: "Advanced edit failed — exporting simplified safe video…",
        });
        try {
          const prepDur =
            prep.preparedFfprobe.durationSec > 0.05
              ? prep.preparedFfprobe.durationSec
              : prep.rawFfprobe.durationSec;
          const { outputPath } = await renderSimpleSafeFallbackMp4({
            ffmpegBin,
            workDir,
            preparedSourcePath: prep.preparedPath,
            preparedDurationSec: Math.max(0.5, prepDur),
            preparedHasAudio: prep.preparedFfprobe.hasAudio,
            lengthSec,
            transcriptSegments: transcriptSegments ?? undefined,
            editStylePreset,
            onProgress,
          });
          return outputPath;
        } catch (safeErr: unknown) {
          const smsg = safeErr instanceof Error ? safeErr.message : String(safeErr);
          attempt = mergeFfprobePrep(
            {
              ...attempt,
              usedSafeRenderFallback: true,
              safeRenderErrorSummary: smsg.slice(0, 6000),
              ffmpegLastCommandSummary: smsg.slice(0, 800),
            },
            prep,
          );
          throw new RenderAttemptFailedError(smsg, attempt);
        }
      }
    };

    let outputPath: string;
    try {
      outputPath = await downloadAndRender(storagePath, "source-primary", "proxy");
    } catch (primaryErr: unknown) {
      const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      const primaryAttempt: RenderFailureAttemptDiagnostics = isRenderAttemptFailedError(primaryErr)
        ? primaryErr.attempt
        : { role: "proxy", storagePath, pipelineError: msg };
      const recoverable =
        isPrimarySourceRecoverableFailure(msg) ||
        isPrimaryDownloadFailure(msg) ||
        (isRenderAttemptFailedError(primaryErr) &&
          Boolean(primaryErr.attempt.normalizeStderrTail || primaryErr.attempt.safeRenderErrorSummary));
      if (!fallbackStoragePath || !recoverable) {
        await fail(msg, finalizeDiagnostics([primaryAttempt], sessionMeta));
        return;
      }
      onProgress({
        stage: "preparing_clips",
        detail: "Primary clip unreadable — retrying full-quality source…",
      });
      if (workDir) {
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
        workDir = "";
      }
      try {
        outputPath = await downloadAndRender(fallbackStoragePath, "source-original", "original");
      } catch (fallbackErr: unknown) {
        const msg2 = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
        const fallbackAttempt: RenderFailureAttemptDiagnostics = isRenderAttemptFailedError(fallbackErr)
          ? fallbackErr.attempt
          : { role: "original", storagePath: fallbackStoragePath, pipelineError: msg2 };
        await fail(
          RENDER_BOTH_SOURCES_FAILED,
          finalizeDiagnostics([primaryAttempt, fallbackAttempt], sessionMeta),
        );
        return;
      }
    }

    await runUpload(outputPath);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Render failed.";
    await fail(msg, finalizeDiagnostics([{ role: "proxy", storagePath, pipelineError: msg }], sessionMeta));
  } finally {
    if (workDir) {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
