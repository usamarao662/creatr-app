/**
 * Server-only: extract / compress audio for OpenAI Whisper (25 MB upload cap).
 * Original video files in Storage are never modified — this runs on a temp copy only.
 */

import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

import ffmpeg from "ffmpeg-static";

const execFileAsync = promisify(execFile);

/** OpenAI Whisper hard limit */
export const WHISPER_MAX_BYTES = 25 * 1024 * 1024;
/** Target output size with headroom for multipart overhead */
const TARGET_MAX_BYTES = 24 * 1024 * 1024;

const AUDIO_PASSTHROUGH_RE = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;

function isAudioOnlyFilename(name: string): boolean {
  return AUDIO_PASSTHROUGH_RE.test(name);
}

function extensionForTemp(name: string): string {
  const base = name.split("?")[0] ?? "";
  const ext = path.extname(base).toLowerCase();
  if (ext && ext.length <= 8) return ext;
  return ".bin";
}

function resolveFfmpegPath(): string {
  const fromEnv = process.env.FFMPEG_BIN?.trim();
  if (fromEnv) return fromEnv;
  if (ffmpeg) return ffmpeg;
  throw new Error(
    "FFmpeg not found. Install ffmpeg-static (supported OS) or set FFMPEG_BIN to your ffmpeg binary.",
  );
}

async function runFfmpegToMp3(params: {
  ffmpegBin: string;
  inputPath: string;
  outputPath: string;
  bitrateK: number;
}): Promise<void> {
  const { ffmpegBin, inputPath, outputPath, bitrateK } = params;
  await execFileAsync(
    ffmpegBin,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      "-i",
      inputPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "libmp3lame",
      "-b:a",
      `${bitrateK}k`,
      "-f",
      "mp3",
      outputPath,
    ],
    {
      maxBuffer: 50 * 1024 * 1024,
      timeout: 1000 * 60 * 4,
    },
  );
}

async function runFfmpegToMp3Vbr(params: { ffmpegBin: string; inputPath: string; outputPath: string }): Promise<void> {
  const { ffmpegBin, inputPath, outputPath } = params;
  await execFileAsync(
    ffmpegBin,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      "-i",
      inputPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "libmp3lame",
      "-q:a",
      "9",
      "-f",
      "mp3",
      outputPath,
    ],
    {
      maxBuffer: 50 * 1024 * 1024,
      timeout: 1000 * 60 * 4,
    },
  );
}

export type PreparedWhisperAudio = {
  blob: Blob;
  /** Filename for Whisper multipart (use .mp3 when transcoded) */
  filename: string;
  usedFfmpeg: boolean;
  outputBytes: number;
};

/**
 * Produces a Blob OpenAI Whisper can accept (≤ 24 MB).
 * - Video or other non–pass-through formats: extract/re-encode to mono 16 kHz MP3 (original bytes are not sent to OpenAI).
 * - Large audio: re-encode with descending CBR, then VBR fallback.
 * - Small audio-only under cap: pass through unchanged.
 */
export async function prepareAudioForWhisper(params: {
  inputBuffer: Buffer;
  originalFilename: string;
}): Promise<PreparedWhisperAudio> {
  const { inputBuffer, originalFilename } = params;
  const name = originalFilename.toLowerCase();

  const smallEnough = inputBuffer.length <= TARGET_MAX_BYTES;
  const audioOnly = isAudioOnlyFilename(name);

  if (smallEnough && audioOnly) {
    const ext = path.extname(name) || ".mp3";
    const mime =
      ext === ".wav"
        ? "audio/wav"
        : ext === ".m4a" || ext === ".aac"
          ? "audio/mp4"
          : ext === ".ogg" || ext === ".opus"
            ? "audio/ogg"
            : "audio/mpeg";
    return {
      blob: new Blob([new Uint8Array(inputBuffer)], { type: mime }),
      filename: originalFilename,
      usedFfmpeg: false,
      outputBytes: inputBuffer.length,
    };
  }

  const ffmpegBin = resolveFfmpegPath();
  const workDir = await fs.mkdtemp(path.join(tmpdir(), "creatr-whisper-"));
  const inputPath = path.join(workDir, `input${extensionForTemp(originalFilename)}`);
  const outputPath = path.join(workDir, "for-whisper.mp3");

  try {
    await fs.writeFile(inputPath, inputBuffer);

    const bitrates = [64, 48, 40, 32, 24, 20, 16];
    for (const br of bitrates) {
      await fs.rm(outputPath, { force: true }).catch(() => {});
      await runFfmpegToMp3({ ffmpegBin, inputPath, outputPath, bitrateK: br });
      const st = await fs.stat(outputPath);
      if (st.size <= TARGET_MAX_BYTES) {
        const outBuf = await fs.readFile(outputPath);
        return {
          blob: new Blob([new Uint8Array(outBuf)], { type: "audio/mpeg" }),
          filename: "whisper-audio.mp3",
          usedFfmpeg: true,
          outputBytes: outBuf.length,
        };
      }
    }

    await fs.rm(outputPath, { force: true }).catch(() => {});
    await runFfmpegToMp3Vbr({ ffmpegBin, inputPath, outputPath });
    const st = await fs.stat(outputPath);
    if (st.size <= TARGET_MAX_BYTES) {
      const outBuf = await fs.readFile(outputPath);
      return {
        blob: new Blob([new Uint8Array(outBuf)], { type: "audio/mpeg" }),
        filename: "whisper-audio.mp3",
        usedFfmpeg: true,
        outputBytes: outBuf.length,
      };
    }

    throw new Error(
      `After compression, audio is still ${Math.ceil(st.size / (1024 * 1024))} MB (Whisper limit ~25 MB). The clip may be too long at speech quality — trim and re-upload, or raise the route maxDuration for very long sources.`,
    );
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
