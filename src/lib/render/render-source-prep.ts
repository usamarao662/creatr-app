/**
 * Server-only: normalize downloaded source to a CFR H.264 + AAC MP4 for stable timeline rendering.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

import ffmpeg from "ffmpeg-static";
import * as path from "node:path";

import { ffprobeFullReportWithFallback, type FfprobeReport } from "@/lib/render/ffprobe-resolve";

const execFileAsync = promisify(execFile);

const OUT_W = 1080;
const OUT_H = 1920;
const FPS = 30;

function resolveFfmpegPath(): string {
  const fromEnv = process.env.FFMPEG_BIN?.trim();
  if (fromEnv) return fromEnv;
  if (ffmpeg) return ffmpeg;
  throw new Error("FFmpeg not found. Set FFMPEG_BIN or install ffmpeg-static.");
}

export type { FfprobeReport };

const PREP_VF = `fps=${FPS},scale=${OUT_W}:${OUT_H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${OUT_W}:${OUT_H}:(iw-${OUT_W})/2:(ih-${OUT_H})/2,setsar=1`;

export type RenderIntermediateResult = {
  preparedPath: string;
  rawFfprobe: FfprobeReport;
  preparedFfprobe: FfprobeReport;
  normalizeArgvSummary: string;
  normalizeStderrTail?: string;
};

export class RenderNormalizeError extends Error {
  readonly stderrTail: string;
  readonly argvSummary: string;
  constructor(message: string, opts: { stderrTail: string; argvSummary: string }) {
    super(message);
    this.name = "RenderNormalizeError";
    this.stderrTail = opts.stderrTail;
    this.argvSummary = opts.argvSummary;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Transcode entire input to vertical 1080×1920, CFR 30, yuv420p H.264, stereo AAC (or generated silence).
 */
export async function prepareRenderIntermediate(params: {
  inputPath: string;
  outputPath: string;
}): Promise<RenderIntermediateResult> {
  const ffmpegBin = resolveFfmpegPath();

  const rawFfprobe = await ffprobeFullReportWithFallback(ffmpegBin, params.inputPath);
  console.log("[creatr-render] ffprobe raw input", {
    input: path.basename(params.inputPath),
    durationSec: rawFfprobe.durationSec,
    hasAudio: rawFfprobe.hasAudio,
    streamsSummary: rawFfprobe.streamsSummary,
  });

  const dur = Math.max(0.05, rawFfprobe.durationSec || 0.05);
  let argvSummary = "";

  const runWithSilentAudio = async () => {
    const d = dur.toFixed(4);
    argvSummary = `ffmpeg (silent AAC underlay) filter_complex → prepared`;
    await execFileAsync(
      ffmpegBin,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-y",
        "-i",
        params.inputPath,
        "-filter_complex",
        `[0:v]${PREP_VF}[v];anullsrc=channel_layout=stereo:sample_rate=48000,atrim=end=${d}[a]`,
        "-map",
        "[v]",
        "-map",
        "[a]",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-shortest",
        "-movflags",
        "+faststart",
        params.outputPath,
      ],
      { maxBuffer: 40 * 1024 * 1024, timeout: 900_000 },
    );
  };

  try {
    if (rawFfprobe.hasAudio) {
      argvSummary = `ffmpeg -i … -vf "${PREP_VF}" -r ${FPS} -map 0:v:0 -map 0:a:0? -c:v libx264 … → prepared`;
      try {
        await execFileAsync(
          ffmpegBin,
          [
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-y",
            "-i",
            params.inputPath,
            "-vf",
            PREP_VF,
            "-r",
            String(FPS),
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "23",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-b:a",
            "128k",
            "-movflags",
            "+faststart",
            params.outputPath,
          ],
          { maxBuffer: 40 * 1024 * 1024, timeout: 900_000 },
        );
      } catch {
        console.warn("[creatr-render] normalize with muxed audio failed, retrying with silent AAC");
        await runWithSilentAudio();
      }
    } else {
      await runWithSilentAudio();
    }
  } catch (e: unknown) {
    const err = e as { stderr?: string; message?: string };
    const stderrTail = (typeof err.stderr === "string" ? err.stderr : "").slice(-6000);
    throw new RenderNormalizeError(err.message ?? "Normalize failed", {
      stderrTail,
      argvSummary,
    });
  }

  const preparedFfprobe = await ffprobeFullReportWithFallback(ffmpegBin, params.outputPath);
  console.log("[creatr-render] ffprobe prepared intermediate", {
    output: path.basename(params.outputPath),
    durationSec: preparedFfprobe.durationSec,
    hasAudio: preparedFfprobe.hasAudio,
    streamsSummary: preparedFfprobe.streamsSummary,
  });

  return {
    preparedPath: params.outputPath,
    rawFfprobe,
    preparedFfprobe,
    normalizeArgvSummary: argvSummary,
  };
}
