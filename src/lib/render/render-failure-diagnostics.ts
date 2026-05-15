/**
 * Shared render-failure diagnostics (server SSE + client panel). No Node-only imports.
 */

export type RenderFailureAttemptRole = "proxy" | "original";

export type RenderFailureAttemptDiagnostics = {
  role: RenderFailureAttemptRole;
  storagePath: string;
  downloadedBytes?: number;
  contentType?: string;
  probeStage?: string;
  parsedDuration?: number | null;
  /** Last lines of ffprobe / ffmpeg stderr (server-truncated). */
  probeStderrTail?: string;
  /** Short human summary derived from stderr (for the panel). */
  probeErrorSummary?: string;
  /** Non-probe failures (download, trim, encode, etc.). */
  pipelineError?: string;
  /** ffprobe JSON (truncated) on raw downloaded file, when captured. */
  ffprobeInputJsonTrunc?: string | null;
  ffprobeInputStreamsSummary?: string | null;
  ffprobeInputFormatDuration?: string | null;
  /** ffprobe JSON on normalized intermediate. */
  ffprobePreparedJsonTrunc?: string | null;
  ffprobePreparedStreamsSummary?: string | null;
  ffprobePreparedFormatDuration?: string | null;
  normalizeArgvSummary?: string | null;
  normalizeStderrTail?: string | null;
  /** Last failing ffmpeg argv summary (advanced or safe path). */
  ffmpegLastCommandSummary?: string | null;
  advancedRenderErrorSummary?: string | null;
  safeRenderErrorSummary?: string | null;
  usedSafeRenderFallback?: boolean;
};

export type RenderSessionDiagnostics = {
  primaryStoragePath: string;
  fallbackStoragePath?: string;
  clientProxyPathHint?: string;
  /** Server render path: safe-only vs timeline. */
  renderMode?: "safe" | "ai_timeline" | "experimental";
};

export type RenderFailureDiagnosticsPayload = {
  attempts: RenderFailureAttemptDiagnostics[];
  suggestedFix: string;
  session?: RenderSessionDiagnostics;
};

const MAX_SUMMARY = 420;

export function summarizeProbeStderr(stderrTail: string | undefined): string {
  if (!stderrTail?.trim()) return "No detailed probe output was captured.";
  const lines = stderrTail
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const tailLines = lines.slice(-6);
  const joined = tailLines.join(" · ");
  if (joined.length <= MAX_SUMMARY) return joined;
  return `…${joined.slice(-MAX_SUMMARY)}`;
}

export function buildSuggestedFix(
  attempts: RenderFailureAttemptDiagnostics[],
  session?: RenderSessionDiagnostics | null,
): string {
  const paths = attempts.map((a) => a.storagePath.toLowerCase()).join(" ");
  const hadProbe = attempts.some((a) => Boolean(a.probeStderrTail || a.probeStage));
  const hadDownload = attempts.some((a) =>
    (a.pipelineError ?? "").includes("Could not download source video"),
  );
  if (hadDownload) {
    return "Storage could not return the file. Check your connection, sign in again, or re-upload the clip.";
  }
  if (paths.includes(".webm") || attempts.some((a) => (a.contentType ?? "").includes("webm"))) {
    return "WebM / browser proxies often fail server-side decode. Use “Convert to render-safe MP4” or export an MP4 with H.264 video and AAC audio.";
  }
  if (hadProbe) {
    return "The server could not read duration/streams (corrupt file, wrong container, or unsupported codec). Re-export as MP4 (H.264 + AAC), use Convert, or try a shorter test clip (10–60s).";
  }
  const base =
    "Try a shorter MP4 (H.264 + AAC), use Convert if your source is WebM or a browser proxy, or re-upload the clip.";
  if (session?.renderMode === "safe") {
    return `${base} Safe Render is simplest with a phone export under 60 seconds — re-upload a short MP4 or run Convert first.`;
  }
  return base;
}

export function enrichAttemptDiagnostics(a: RenderFailureAttemptDiagnostics): RenderFailureAttemptDiagnostics {
  const summary =
    a.probeErrorSummary ?? (a.probeStderrTail ? summarizeProbeStderr(a.probeStderrTail) : undefined);
  return summary ? { ...a, probeErrorSummary: summary } : { ...a };
}
