/**
 * Server-only: minimal vertical export (safe path) — no AI timeline, transitions, or segment mapping.
 */

import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { promisify } from "node:util";

import type { BriefLengthSec, TranscriptSegment } from "@/lib/project/brief";
import type { EditStylePresetId } from "@/lib/project/edit-style-presets";
import { renderStyleOptionsFromPreset } from "@/lib/project/edit-style-presets";
import { resolveFfprobeExecutable } from "@/lib/render/ffprobe-resolve";

type SafeRenderProgress = { stage: string; detail?: string };

const execFileAsync = promisify(execFile);

/** Match prepare step CFR so players see steady frame cadence (avoid copy-trim PTS/GOP freezes). */
const SAFE_OUT_FPS = 30;

/** Normalize timestamps then force CFR before optional subs burn-in. */
const SAFE_VF_BASE = `setpts=PTS-STARTPTS,fps=${SAFE_OUT_FPS}`;

function escapeAssText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\r?\n/g, "\\N");
}

function assTimestamp(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const cs = Math.floor((s % 1) * 100 + 0.5);
  const whole = Math.floor(s);
  return `${h}:${String(m).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function buildSimpleAssForWindow(params: {
  trimDur: number;
  transcriptSegments: TranscriptSegment[] | null | undefined;
  editStylePreset: EditStylePresetId;
}): string {
  const style = renderStyleOptionsFromPreset(params.editStylePreset);
  const { captionFontSize: fs, captionMarginV: mv, captionOutline: ol, captionShadow: sh } = style;
  const lines: string[] = [
    "[Script Info]",
    "Title: Creatr safe render captions",
    "ScriptType: v4.00+",
    "WrapStyle: 0",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,Arial,${fs},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${ol},${sh},2,56,56,${mv},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const segs = Array.isArray(params.transcriptSegments) ? params.transcriptSegments : [];
  let count = 0;
  for (const s of segs) {
    if (count >= 40) break;
    if (!Number.isFinite(s.start) || !Number.isFinite(s.end)) continue;
    if (s.end <= 0 || s.start >= params.trimDur) continue;
    const t0 = Math.max(0, s.start);
    const t1 = Math.min(params.trimDur, Math.max(t0 + 0.2, s.end));
    const text = typeof s.text === "string" ? s.text.trim() : "";
    if (!text) continue;
    lines.push(`Dialogue: 0,${assTimestamp(t0)},${assTimestamp(t1)},Default,,0,0,0,,${escapeAssText(text.slice(0, 200))}`);
    count++;
  }
  return lines.join("\n");
}

/**
 * Trimmed silent AAC matching video trim (avoid infinite anullsrc + -shortest mux quirks).
 * duration must be a decimal seconds string.
 */
function anullsrcTrimmedInput(durationSecStr: string): string {
  return `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${durationSecStr}`;
}

/** Always re-encode video (no stream copy) for correct CFR + PTS after trim. */
async function ffmpegTrimNoSubtitles(params: {
  ffmpegBin: string;
  preparedSourcePath: string;
  trimDur: number;
  outFinal: string;
  /** When false, mux silent AAC (phone exports must always carry an audio track). */
  preparedHasAudio: boolean;
}): Promise<void> {
  const { ffmpegBin, preparedSourcePath, trimDur, outFinal, preparedHasAudio } = params;
  const durStr = trimDur.toFixed(4);

  if (!preparedHasAudio) {
    await execFileAsync(
      ffmpegBin,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-y",
        "-i",
        preparedSourcePath,
        "-t",
        String(trimDur),
        "-f",
        "lavfi",
        "-i",
        anullsrcTrimmedInput(durStr),
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-vf",
        SAFE_VF_BASE,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        "-r",
        String(SAFE_OUT_FPS),
        "-vsync",
        "cfr",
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
        outFinal,
      ],
      { maxBuffer: 50 * 1024 * 1024, timeout: 600_000 },
    );
    return;
  }

  await execFileAsync(
    ffmpegBin,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      "-i",
      preparedSourcePath,
      "-t",
      String(trimDur),
      "-vf",
      SAFE_VF_BASE,
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-pix_fmt",
      "yuv420p",
      "-r",
      String(SAFE_OUT_FPS),
      "-vsync",
      "cfr",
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
      outFinal,
    ],
    { maxBuffer: 50 * 1024 * 1024, timeout: 600_000 },
  );
}

/** Post-encode sanity: duration + frame count (detect frozen / single-frame outputs). */
async function logSafeRenderOutputSanity(ffmpegBin: string, outPath: string, trimDur: number): Promise<void> {
  const probe = resolveFfprobeExecutable(ffmpegBin);
  if (!probe) {
    console.warn("[creatr-render] safe-render sanity: ffprobe unavailable, skipping frame check");
    return;
  }
  try {
    const { stdout: fmtDur } = await execFileAsync(
      probe,
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", outPath],
      { maxBuffer: 512 * 1024, timeout: 60_000 },
    );
    const durationSec = parseFloat(String(fmtDur).trim()) || 0;

    let nbFrames = 0;
    let rFrameRate = "";
    let avgFrameRate = "";
    try {
      const { stdout: stOut } = await execFileAsync(
        probe,
        [
          "-v",
          "error",
          "-count_frames",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=nb_read_frames,r_frame_rate,avg_frame_rate",
          "-of",
          "csv=p=0",
          outPath,
        ],
        { maxBuffer: 512 * 1024, timeout: 300_000 },
      );
      const line = String(stOut).trim().split("\n")[0] ?? "";
      const parts = line.split(",");
      nbFrames = parseInt(parts[0] ?? "", 10) || 0;
      rFrameRate = parts[1]?.trim() ?? "";
      avgFrameRate = parts[2]?.trim() ?? "";
    } catch {
      /* nb_read_frames unsupported or probe failed — duration-only check below */
    }

    const minFramesForMotion = Math.max(3, Math.floor(durationSec * (SAFE_OUT_FPS * 0.5)));
    const looksFrozen = nbFrames > 0 && durationSec > 0.25 && nbFrames < minFramesForMotion;

    const payload = {
      out: path.basename(outPath),
      durationSec: Number(durationSec.toFixed(3)),
      nbReadFrames: nbFrames > 0 ? nbFrames : undefined,
      rFrameRate: rFrameRate || undefined,
      avgFrameRate: avgFrameRate || undefined,
      trimTargetSec: Number(trimDur.toFixed(3)),
    };

    if (looksFrozen) {
      console.warn("[creatr-render] safe-render sanity: output may be frozen (very few video frames)", payload);
    } else {
      console.log("[creatr-render] safe-render sanity: playback check", payload);
    }
  } catch (e) {
    console.warn("[creatr-render] safe-render sanity: probe failed", {
      out: path.basename(outPath),
      err: e instanceof Error ? e.message : String(e),
    });
  }
}

/**
 * Safe Render Only: trimmed vertical MP4 from an **already normalized** prepared file.
 * Does not use AI timeline, transitions, or segment mapping.
 */
export async function renderSafeModeOnlyExport(params: {
  ffmpegBin: string;
  workDir: string;
  preparedSourcePath: string;
  preparedDurationSec: number;
  /** From ffprobe on the normalized intermediate; when false, mux silent AAC. */
  preparedHasAudio?: boolean;
  lengthSec: BriefLengthSec;
  transcriptSegments?: TranscriptSegment[] | null;
  editStylePreset: EditStylePresetId;
  onProgress: (p: SafeRenderProgress) => void;
}): Promise<{ outputPath: string }> {
  const {
    ffmpegBin,
    workDir,
    preparedSourcePath,
    preparedDurationSec,
    lengthSec,
    transcriptSegments,
    editStylePreset,
    onProgress,
  } = params;
  const preparedHasAudio = params.preparedHasAudio !== false;
  const trimDur = Math.max(0.5, Math.min(preparedDurationSec, Number(lengthSec)));
  const outFinal = path.join(workDir, "final-safe-only.mp4");

  onProgress({ stage: "adding_captions", detail: "Checking transcript for captions…" });
  let assBody = "";
  let assEsc = "";
  let hasDialogue = false;
  try {
    assBody = buildSimpleAssForWindow({ trimDur, transcriptSegments, editStylePreset });
    const assPath = path.join(workDir, "safe-only-captions.ass");
    await fs.writeFile(assPath, assBody, "utf8");
    assEsc = assPath.replace(/\\/g, "/").replace(":", "\\:");
    hasDialogue = assBody.split("\n").some((l) => l.startsWith("Dialogue: 0,"));
  } catch {
    onProgress({ stage: "adding_captions", detail: "Caption setup failed — exporting without captions" });
    assBody = "";
    assEsc = "";
    hasDialogue = false;
  }

  if (hasDialogue && assEsc) {
    onProgress({ stage: "adding_captions", detail: "Burning basic captions…" });
    try {
      if (!preparedHasAudio) {
        const durStr = trimDur.toFixed(4);
        await execFileAsync(
          ffmpegBin,
          [
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-y",
            "-i",
            preparedSourcePath,
            "-t",
            String(trimDur),
            "-f",
            "lavfi",
            "-i",
            anullsrcTrimmedInput(durStr),
            "-filter_complex",
            `[0:v]${SAFE_VF_BASE},subtitles='${assEsc}':charenc=UTF-8[v]`,
            "-map",
            "[v]",
            "-map",
            "1:a:0",
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "23",
            "-pix_fmt",
            "yuv420p",
            "-r",
            String(SAFE_OUT_FPS),
            "-vsync",
            "cfr",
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
            outFinal,
          ],
          { maxBuffer: 50 * 1024 * 1024, timeout: 600_000 },
        );
      } else {
        await execFileAsync(
          ffmpegBin,
          [
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-y",
            "-i",
            preparedSourcePath,
            "-t",
            String(trimDur),
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-vf",
            `${SAFE_VF_BASE},subtitles='${assEsc}':charenc=UTF-8`,
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "23",
            "-pix_fmt",
            "yuv420p",
            "-r",
            String(SAFE_OUT_FPS),
            "-vsync",
            "cfr",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-movflags",
            "+faststart",
            outFinal,
          ],
          { maxBuffer: 50 * 1024 * 1024, timeout: 600_000 },
        );
      }
    } catch {
      onProgress({ stage: "adding_captions", detail: "Caption burn-in failed — exporting without captions" });
      await ffmpegTrimNoSubtitles({ ffmpegBin, preparedSourcePath, trimDur, outFinal, preparedHasAudio });
    }
  } else {
    onProgress({ stage: "adding_captions", detail: "No captions in this window — exporting video only" });
    await ffmpegTrimNoSubtitles({ ffmpegBin, preparedSourcePath, trimDur, outFinal, preparedHasAudio });
  }

  await logSafeRenderOutputSanity(ffmpegBin, outFinal, trimDur);

  return { outputPath: outFinal };
}

/** Used when advanced timeline render fails; same trim rules as safe-only (first N seconds, N = 15|30|60). */
export async function renderSimpleSafeFallbackMp4(params: {
  ffmpegBin: string;
  workDir: string;
  preparedSourcePath: string;
  preparedDurationSec: number;
  preparedHasAudio?: boolean;
  lengthSec: BriefLengthSec;
  transcriptSegments?: TranscriptSegment[] | null;
  editStylePreset: EditStylePresetId;
  onProgress: (p: SafeRenderProgress) => void;
}): Promise<{ outputPath: string }> {
  return renderSafeModeOnlyExport(params);
}
