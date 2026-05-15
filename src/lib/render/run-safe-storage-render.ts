/**
 * Server-only: shared Safe Render pipeline (Preview `/api/render/timeline` + Video Agent).
 * Download → prepareRenderIntermediate → renderSafeModeOnlyExport.
 */

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { BriefLengthSec, EditStylePresetId, TranscriptSegment } from "@/lib/project/brief";
import {
  buildSuggestedFix,
  enrichAttemptDiagnostics,
  type RenderFailureAttemptDiagnostics,
  type RenderFailureDiagnosticsPayload,
  type RenderSessionDiagnostics,
} from "@/lib/render/render-failure-diagnostics";
import { renderSafeModeOnlyExport } from "@/lib/render/render-simple-safe";
import {
  prepareRenderIntermediate,
  RenderNormalizeError,
  type RenderIntermediateResult,
} from "@/lib/render/render-source-prep";
import type { SafeRenderSourceAttempt } from "@/lib/render/safe-render-sources";
import { RENDER_SOURCE_DURATION_ERROR, resolveFfmpegPath } from "@/lib/render/timeline-ffmpeg";
import { VIDEO_BUCKET } from "@/lib/storage/constants";

const RENDER_BOTH_SOURCES_FAILED =
  "This video could not be processed. Please re-upload as MP4.";

export type SafeStorageRenderLogTag = "creatr-render" | "agent-render";

export type RunSafeStorageRenderParams = {
  supabase: SupabaseClient;
  logTag: SafeStorageRenderLogTag;
  lengthSec: BriefLengthSec;
  editStylePreset: EditStylePresetId;
  transcriptSegments: TranscriptSegment[] | null;
  onProgress: (p: { stage: string; detail?: string }) => void;
  /** Ordered sources; when set, tries each recoverable failure in sequence. */
  attemptPaths: SafeRenderSourceAttempt[];
  proxyKey: string;
  convertedPath: string | null;
  originalPath: string | null;
  clientProxyPathHint?: string;
};

export type RunSafeStorageRenderResult =
  | { ok: true; mp4: Buffer; finalStoragePath: string }
  | { ok: false; message: string; diagnostics: RenderFailureDiagnosticsPayload };

function logSafe(tag: SafeStorageRenderLogTag, msg: string, data?: Record<string, unknown>) {
  if (data) console.log(`[${tag}] ${msg}`, data);
  else console.log(`[${tag}] ${msg}`);
}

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

function diagRoleForSource(role: SafeRenderSourceAttempt["role"]): RenderFailureAttemptDiagnostics["role"] {
  return role === "original" ? "original" : "proxy";
}

export async function runSafeStorageRender(params: RunSafeStorageRenderParams): Promise<RunSafeStorageRenderResult> {
  const {
    supabase,
    logTag,
    lengthSec,
    editStylePreset,
    transcriptSegments,
    onProgress,
    attemptPaths,
    proxyKey,
    convertedPath,
    originalPath,
    clientProxyPathHint,
  } = params;

  const primaryStoragePath = attemptPaths[0]?.path ?? proxyKey;
  const fallbackStoragePath = attemptPaths[1]?.path ?? "";

  const sessionMeta: RenderSessionDiagnostics = {
    primaryStoragePath,
    ...(fallbackStoragePath ? { fallbackStoragePath } : {}),
    ...(clientProxyPathHint ? { clientProxyPathHint } : {}),
    renderMode: "safe",
  };

  logSafe(logTag, "starting Safe Render", {
    renderMode: "safe",
    proxyKey,
    convertedPath,
    originalPath,
    fallbackPath: fallbackStoragePath || null,
    clientProxyPathHint: clientProxyPathHint ?? null,
    attemptOrder: attemptPaths.map((a) => ({ path: a.path, role: a.role, label: a.label })),
  });

  let workDir = "";
  const collectedAttempts: RenderFailureAttemptDiagnostics[] = [];

  const downloadAndSafeRender = async (
    objectPath: string,
    localBase: string,
    diagRole: RenderFailureAttemptDiagnostics["role"],
  ): Promise<string> => {
    onProgress({ stage: "preparing_video", detail: "Downloading source…" });
    const { data: blob, error: dlError } = await supabase.storage.from(VIDEO_BUCKET).download(objectPath);
    if (dlError || !blob) {
      const base = dlError?.message?.trim() || "Storage download failed";
      const msg = `${base} (Could not download source video.)`;
      throw new RenderAttemptFailedError(msg, {
        role: diagRole,
        storagePath: objectPath,
        downloadedBytes: 0,
        contentType: "(none)",
        pipelineError: msg,
      });
    }
    const buf = Buffer.from(await blob.arrayBuffer());
    const contentType = blob.type || "(unknown)";
    logSafe(logTag, "source download", {
      storagePath: objectPath,
      bytes: buf.length,
      contentType,
      session: sessionMeta,
    });
    if (!workDir) {
      workDir = await fs.mkdtemp(path.join(os.tmpdir(), `creatr-${logTag}-safe-`));
    }
    const ext = path.extname(objectPath) || ".mp4";
    const srcPath = path.join(workDir, `${localBase}${ext}`);
    const preparedPath = path.join(workDir, `${localBase}-prepared.mp4`);
    await fs.writeFile(srcPath, buf);
    onProgress({ stage: "preparing_video", detail: "Preparing video…" });
    onProgress({ stage: "converting_mp4", detail: "Converting to MP4 (H.264 / AAC, 1080×1920)…" });
    const ffmpegBin = resolveFfmpegPath();
    let prep: RenderIntermediateResult;
    try {
      prep = await prepareRenderIntermediate({ inputPath: srcPath, outputPath: preparedPath });
    } catch (pe: unknown) {
      const msg = pe instanceof Error ? pe.message : String(pe);
      const baseAttempt: RenderFailureAttemptDiagnostics = {
        role: diagRole,
        storagePath: objectPath,
        downloadedBytes: buf.length,
        contentType,
        pipelineError: msg.slice(0, 2000),
        normalizeStderrTail:
          pe instanceof RenderNormalizeError ? pe.stderrTail.slice(-8000) : undefined,
        normalizeArgvSummary: pe instanceof RenderNormalizeError ? pe.argvSummary : undefined,
      };
      console.error(`[${logTag}] safe input normalize failed`, { objectPath, err: msg });
      throw new RenderAttemptFailedError(msg, baseAttempt);
    }
    logSafe(logTag, "safe render diagnostics (normalized)", {
      storagePath: objectPath,
      session: sessionMeta,
      downloadedBytes: buf.length,
      contentType,
      ffprobeInputDuration: prep.rawFfprobe.durationSec,
      ffprobePreparedDuration: prep.preparedFfprobe.durationSec,
    });
    const prepDur =
      prep.preparedFfprobe.durationSec > 0.05
        ? prep.preparedFfprobe.durationSec
        : prep.rawFfprobe.durationSec;
    const { outputPath } = await renderSafeModeOnlyExport({
      ffmpegBin,
      workDir,
      preparedSourcePath: prep.preparedPath,
      preparedDurationSec: Math.max(0.5, prepDur),
      preparedHasAudio: prep.preparedFfprobe.hasAudio,
      lengthSec,
      transcriptSegments: transcriptSegments ?? undefined,
      editStylePreset,
      onProgress: (p) => onProgress({ stage: p.stage, detail: p.detail }),
    });
    onProgress({ stage: "converting_mp4", detail: "Encode complete" });
    return outputPath;
  };

  try {
    if (attemptPaths.length === 0) {
      return {
        ok: false,
        message: "No render source paths.",
        diagnostics: finalizeDiagnostics([], sessionMeta),
      };
    }

    let finalStoragePath = "";
    let outputPath = "";

    for (let i = 0; i < attemptPaths.length; i++) {
      const attempt = attemptPaths[i]!;
      const diagRole = diagRoleForSource(attempt.role);
      logSafe(logTag, "trying source", {
        index: i + 1,
        total: attemptPaths.length,
        selectedSourcePath: attempt.path,
        sourceRole: attempt.role,
        label: attempt.label,
      });

      try {
        outputPath = await downloadAndSafeRender(attempt.path, `source-${i}`, diagRole);
        finalStoragePath = attempt.path;
        break;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const attemptDiag: RenderFailureAttemptDiagnostics = isRenderAttemptFailedError(err)
          ? err.attempt
          : {
              role: diagRole,
              storagePath: attempt.path,
              pipelineError: msg,
            };
        collectedAttempts.push(attemptDiag);

        const recoverable =
          isPrimarySourceRecoverableFailure(msg) ||
          isPrimaryDownloadFailure(msg) ||
          (isRenderAttemptFailedError(err) &&
            Boolean(err.attempt.normalizeStderrTail || err.attempt.safeRenderErrorSummary));

        const hasMore = i < attemptPaths.length - 1;
        if (!hasMore || !recoverable) {
          logSafe(logTag, "all sources failed", {
            finalRenderPathUsed: null,
            lastError: msg,
          });
          return {
            ok: false,
            message: collectedAttempts.length > 1 ? RENDER_BOTH_SOURCES_FAILED : msg,
            diagnostics: finalizeDiagnostics(collectedAttempts, sessionMeta),
          };
        }

        const next = attemptPaths[i + 1]!;
        logSafe(logTag, "primary failed, retrying next source", {
          failedPath: attempt.path,
          nextPath: next.path,
          nextRole: next.role,
          error: msg.slice(0, 400),
        });
        onProgress({
          stage: "preparing_video",
          detail: `Retrying with ${next.label}…`,
        });
        if (workDir) {
          await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
          workDir = "";
        }
      }
    }

    if (!outputPath || !finalStoragePath) {
      return {
        ok: false,
        message: RENDER_BOTH_SOURCES_FAILED,
        diagnostics: finalizeDiagnostics(collectedAttempts, sessionMeta),
      };
    }

    logSafe(logTag, "render succeeded", {
      renderMode: "safe",
      selectedSourcePath: attemptPaths[0]?.path,
      convertedPath,
      fallbackPath: fallbackStoragePath || originalPath,
      finalRenderPathUsed: finalStoragePath,
    });

    const mp4 = await fs.readFile(outputPath);
    return { ok: true, mp4, finalStoragePath };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Render failed.";
    return {
      ok: false,
      message: msg,
      diagnostics: finalizeDiagnostics(
        collectedAttempts.length
          ? collectedAttempts
          : [{ role: "proxy", storagePath: primaryStoragePath, pipelineError: msg }],
        sessionMeta,
      ),
    };
  } finally {
    if (workDir) {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
