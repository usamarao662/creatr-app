/**
 * Server-only: sample JPEG frames + basic metadata from a video buffer via FFmpeg.
 */

import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

import ffmpeg from "ffmpeg-static";

const execFileAsync = promisify(execFile);

function resolveFfmpegPath(): string {
  const fromEnv = process.env.FFMPEG_BIN?.trim();
  if (fromEnv) return fromEnv;
  if (ffmpeg) return ffmpeg;
  throw new Error(
    "FFmpeg not found. Set FFMPEG_BIN or install ffmpeg-static for your platform.",
  );
}

function parseProbeFromFfmpegStderr(stderr: string): {
  durationSec: number | null;
  width: number | null;
  height: number | null;
} {
  let durationSec: number | null = null;
  const durM = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}\.\d+)/);
  if (durM) {
    const h = parseInt(durM[1], 10);
    const m = parseInt(durM[2], 10);
    const s = parseFloat(durM[3]);
    if (Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s)) {
      durationSec = h * 3600 + m * 60 + s;
    }
  }
  let width: number | null = null;
  let height: number | null = null;
  const whM = stderr.match(/Stream\s+#\d+:\d+.*Video:.*\s(\d{3,5})x(\d{3,5})/);
  if (whM) {
    width = parseInt(whM[1], 10);
    height = parseInt(whM[2], 10);
    if (!Number.isFinite(width)) width = null;
    if (!Number.isFinite(height)) height = null;
  }
  return { durationSec, width, height };
}

function sampleTimestamps(durationSec: number | null): number[] {
  if (durationSec != null && durationSec > 0.5) {
    const d = Math.max(durationSec, 0.6);
    return [0.08 * d, 0.32 * d, 0.56 * d, 0.78 * d].map((t) => Math.min(Math.max(0.25, t), d - 0.05));
  }
  return [0.5, 2, 4, 7];
}

export type ExtractedVideoFrame = {
  /** JPEG bytes as base64 (no data: prefix). */
  jpegBase64: string;
  /** Human label e.g. "3.2s". */
  timeLabel: string;
};

export type ExtractedVideoContext = {
  frames: ExtractedVideoFrame[];
  durationSec: number | null;
  width: number | null;
  height: number | null;
  /** Human-readable one-liner for the model. */
  metadataSummary: string;
};

/**
 * Writes the buffer to a temp file, probes duration/resolution, extracts up to 4 JPEGs.
 */
export async function extractVideoFramesForAnalysis(params: {
  inputBuffer: Buffer;
  originalFilename: string;
}): Promise<ExtractedVideoContext> {
  const ffmpegBin = resolveFfmpegPath();
  const workDir = await fs.mkdtemp(path.join(tmpdir(), "creatr-van-"));
  const ext = path.extname(params.originalFilename) || ".mp4";
  const inputPath = path.join(workDir, `src${ext}`);

  try {
    await fs.writeFile(inputPath, params.inputBuffer);

    let stderr = "";
    try {
      const r = await execFileAsync(ffmpegBin, ["-hide_banner", "-i", inputPath, "-f", "null", "-"], {
        maxBuffer: 20 * 1024 * 1024,
        timeout: 180_000,
      });
      stderr = `${r.stderr ?? ""}${r.stdout ?? ""}`;
    } catch (e: unknown) {
      const err = e as { stderr?: string };
      stderr = typeof err.stderr === "string" ? err.stderr : "";
    }

    const { durationSec, width, height } = parseProbeFromFfmpegStderr(stderr);
    const times = sampleTimestamps(durationSec);

    const frames: ExtractedVideoFrame[] = [];
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      const outPath = path.join(workDir, `frame-${i}.jpg`);
      try {
        await fs.rm(outPath, { force: true }).catch(() => {});
        await execFileAsync(
          ffmpegBin,
          [
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-y",
            "-ss",
            String(t),
            "-i",
            inputPath,
            "-frames:v",
            "1",
            "-vf",
            "scale=768:-1",
            "-q:v",
            "3",
            outPath,
          ],
          { maxBuffer: 30 * 1024 * 1024, timeout: 120_000 },
        );
        const buf = await fs.readFile(outPath);
        if (buf.length > 0) {
          frames.push({
            jpegBase64: buf.toString("base64"),
            timeLabel: `${t.toFixed(2)}s`,
          });
        }
      } catch {
        /* skip failed seek */
      }
    }

    const parts: string[] = [];
    if (durationSec != null) parts.push(`duration ~${durationSec.toFixed(1)}s`);
    if (width && height) parts.push(`resolution ${width}×${height}`);
    parts.push(`filename ${params.originalFilename}`);
    const metadataSummary = parts.join(" · ");

    return { frames, durationSec, width, height, metadataSummary };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
