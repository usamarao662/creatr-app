/**
 * Server-only: resolve ffprobe binary (ffmpeg-static does not ship ffprobe).
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import * as path from "node:path";
import { promisify } from "node:util";

import { path as ffprobeStaticBin } from "ffprobe-static";

import { parseDurationFromProbe } from "@/lib/render/ffmpeg-probe-parse";

const execFileAsync = promisify(execFile);

const MAX_JSON_LOG = 14_000;

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n…[truncated ${s.length - max} chars]`;
}

function guessFfprobeBesideFfmpeg(ffmpegBin: string): string | null {
  const dir = path.dirname(ffmpegBin);
  const bn = path.basename(ffmpegBin);
  if (!bn.toLowerCase().includes("ffmpeg")) return null;
  const probeBn = bn.replace(/ffmpeg/i, "ffprobe");
  return path.join(dir, probeBn);
}

function getFfprobeStaticBinaryPath(): string | null {
  const p = typeof ffprobeStaticBin === "string" ? ffprobeStaticBin.trim() : "";
  return p && existsSync(p) ? p : null;
}

/**
 * Resolved path to an ffprobe executable, or null if none found on disk (use FFmpeg demux fallback).
 */
export function resolveFfprobeExecutable(ffmpegBin: string): string | null {
  const fromEnv = process.env.FFPROBE_BIN?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  const fromPkg = getFfprobeStaticBinaryPath();
  if (fromPkg) return fromPkg;

  const beside = guessFfprobeBesideFfmpeg(ffmpegBin);
  if (beside && existsSync(beside)) return beside;

  return null;
}

function isErrnoException(e: unknown): e is NodeJS.ErrnoException {
  return typeof e === "object" && e !== null && "code" in e;
}

function hasAudioStream(stderr: string): boolean {
  return /Stream\s+#\d+:\d+.*Audio:/.test(stderr);
}

function streamsSummaryFromFfmpegStderr(stderr: string): string {
  const m = stderr.match(/Stream #\d+:\d+[^\n]*/g);
  return (m ?? []).slice(0, 24).join(" | ") || "(no streams parsed from ffmpeg -i)";
}

export type FfprobeReport = {
  durationSec: number;
  hasAudio: boolean;
  jsonTruncated: string;
  /** Short text: codec, type, tags from streams */
  streamsSummary: string;
};

async function execFfprobeJson(ffprobePath: string, inputPath: string): Promise<FfprobeReport> {
  const { stdout } = await execFileAsync(
    ffprobePath,
    [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      inputPath,
    ],
    { maxBuffer: 25 * 1024 * 1024, timeout: 180_000 },
  );
  const raw = String(stdout ?? "").trim();
  let durationSec = 0;
  let hasAudio = false;
  const parts: string[] = [];
  try {
    const j = JSON.parse(raw) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; codec_name?: string; index?: number }>;
    };
    const d = parseFloat(String(j.format?.duration ?? ""));
    if (Number.isFinite(d) && d > 0) durationSec = d;
    for (const s of j.streams ?? []) {
      const t = s.codec_type;
      const c = s.codec_name ?? "?";
      if (t === "audio") hasAudio = true;
      parts.push(`#${s.index ?? "?"} ${t ?? "?"}:${c}`);
    }
  } catch {
    parts.push("(could not parse ffprobe JSON)");
  }
  return {
    durationSec,
    hasAudio,
    jsonTruncated: truncate(raw, MAX_JSON_LOG),
    streamsSummary: parts.slice(0, 24).join(" | ") || "(no streams)",
  };
}

async function ffmpegDemuxFullReport(ffmpegBin: string, inputPath: string): Promise<FfprobeReport> {
  let stderr = "";
  try {
    const r = await execFileAsync(
      ffmpegBin,
      [
        "-hide_banner",
        "-loglevel",
        "info",
        "-nostdin",
        "-analyzeduration",
        "100M",
        "-probesize",
        "100M",
        "-i",
        inputPath,
        "-f",
        "null",
        "-",
      ],
      { maxBuffer: 20 * 1024 * 1024, timeout: 180_000 },
    );
    stderr = `${r.stderr ?? ""}${r.stdout ?? ""}`;
  } catch (e: unknown) {
    if (isErrnoException(e) && e.code === "ENOENT") {
      throw new Error(
        "FFmpeg binary could not be executed (ENOENT). Set FFMPEG_BIN to an absolute path to ffmpeg on this machine.",
      );
    }
    const err = e as { stderr?: string; stdout?: string };
    stderr = `${typeof err.stderr === "string" ? err.stderr : ""}${typeof err.stdout === "string" ? err.stdout : ""}`;
  }

  const durationSec = parseDurationFromProbe(stderr) ?? 0;
  const hasAudio = hasAudioStream(stderr);
  const note =
    "(probe via ffmpeg demux; ffprobe not available — install ffprobe-static or set FFPROBE_BIN to a valid ffprobe binary)\n";
  return {
    durationSec,
    hasAudio,
    jsonTruncated: truncate(`${note}${stderr}`, MAX_JSON_LOG),
    streamsSummary: streamsSummaryFromFfmpegStderr(stderr),
  };
}

/**
 * Full container report: prefers ffprobe (static / env / beside ffmpeg), falls back to `ffmpeg -i` demux on ENOENT or when no ffprobe path exists.
 */
export async function ffprobeFullReportWithFallback(ffmpegBin: string, inputPath: string): Promise<FfprobeReport> {
  const resolved = resolveFfprobeExecutable(ffmpegBin);
  if (resolved) {
    try {
      return await execFfprobeJson(resolved, inputPath);
    } catch (e: unknown) {
      if (isErrnoException(e) && e.code === "ENOENT") {
        console.warn("[creatr-render] ffprobe spawn ENOENT; falling back to ffmpeg demux probe", {
          attempted: resolved,
        });
        return await ffmpegDemuxFullReport(ffmpegBin, inputPath);
      }
      throw e;
    }
  }

  console.warn("[creatr-render] no ffprobe binary resolved; using ffmpeg demux probe", {
    ffmpegBin: path.basename(ffmpegBin),
  });
  return await ffmpegDemuxFullReport(ffmpegBin, inputPath);
}

/** Audio stream count for convert-for-render (0 if none). */
export async function countAudioStreamsWithFallback(ffmpegBin: string, inputPath: string): Promise<number> {
  const resolved = resolveFfprobeExecutable(ffmpegBin);
  if (resolved) {
    try {
      const { stdout } = await execFileAsync(
        resolved,
        ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", inputPath],
        { maxBuffer: 512 * 1024, timeout: 120_000 },
      );
      return stdout.trim() ? stdout.trim().split("\n").filter(Boolean).length : 0;
    } catch (e: unknown) {
      if (!isErrnoException(e) || e.code !== "ENOENT") {
        return 0;
      }
      console.warn("[creatr-render] ffprobe ENOENT during audio count; falling back to ffmpeg stderr parse");
    }
  }

  let stderr = "";
  try {
    const r = await execFileAsync(
      ffmpegBin,
      [
        "-hide_banner",
        "-loglevel",
        "info",
        "-nostdin",
        "-analyzeduration",
        "50M",
        "-probesize",
        "50M",
        "-i",
        inputPath,
        "-f",
        "null",
        "-",
      ],
      { maxBuffer: 10 * 1024 * 1024, timeout: 120_000 },
    );
    stderr = `${r.stderr ?? ""}${r.stdout ?? ""}`;
  } catch (e: unknown) {
    const err = e as { stderr?: string; stdout?: string };
    stderr = `${typeof err.stderr === "string" ? err.stderr : ""}${typeof err.stdout === "string" ? err.stdout : ""}`;
  }
  return hasAudioStream(stderr) ? 1 : 0;
}
