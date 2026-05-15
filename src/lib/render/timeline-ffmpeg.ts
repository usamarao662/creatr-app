/**
 * Server-only: FFmpeg pipeline from AI Edit Timeline → vertical MP4 (1080×1920).
 * Prioritizes stability over fancy effects.
 *
 * --- Timeline / preset fields that affect this render (v2) ---
 * Per segment (EditTimelineSegment):
 * - startSec / endSec → source trim windows (via mapTimelineToSourceRanges + sanitize).
 * - captionText → burned ASS dialogue (timing follows output cut/fade structure).
 * - transitionSuggestion + suggestedCutType + pacingInstruction → transition kind (hard cut vs fade vs whip),
 *   xfade transition name, crossfade durations, and concat vs xfade path.
 * - clipPurpose → hook-zoom heuristic with hookMarker overlap (segment 0 only).
 * AiEditTimelinePlan.hookMarker / endingMarker → output-time overlap picks ASS style (Hook / Ending vs Default).
 * EditStylePresetId → min segment length, fade scale, caption font/outline/margins; comedy/reel captions forced bold;
 *   preset biases ambiguous transitions (e.g. luxury → softer fades).
 * --- Cinematic engine (opt-in via env; default off) ---
 * CREATR_RENDER_DECISION_ENGINE / CREATR_RENDER_ADVANCED_CAPTIONS / CREATR_RENDER_RETENTION_FADE_BIAS /
 * CREATR_RETENTION_INTELLIGENCE / CREATR_QUALITY_SCORING / CREATR_POST_RENDER_QA / CREATR_DEAD_TIME_V1
 * See `src/lib/render/render-feature-flags.ts`. When off, behavior matches the stable v2 path above.
 * If a segment’s FFmpeg trim fails with the “styled” vf chain, that segment is retried once with baseline scale/crop only.
 */

import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { promisify } from "node:util";

import ffmpeg from "ffmpeg-static";

import type { AiDirectorPlan, AiEditTimelinePlan, BriefLengthSec, EditTimelineSegment, TranscriptSegment, VideoAnalysis } from "@/lib/project/brief";
import type { EditStylePresetId } from "@/lib/project/edit-style-presets";
import {
  coerceCreatorRenderControls,
  creatorIntensityMultipliers,
  renderStyleWithCreator,
  type CreatorRenderControls,
} from "@/lib/project/creator-render-controls";
import { isTalkingHeadEditContext, renderStyleOptionsFromPreset, type RenderStyleFromPreset } from "@/lib/project/edit-style-presets";
import {
  buildEditDecisions,
  emphasisAnimationsFromDecisions,
  emphasisWordsFromDecisions,
  pickEmphasisWord,
  type VisualEditInstruction,
  zoomMultiplierForSegment,
} from "@/lib/render/edit-decisions";
import { evaluateRenderQuality } from "@/lib/render/post-render-quality";
import {
  isDeadTimeRemovalV1Enabled,
  isQualityScoringEnabled,
  isRenderDecisionEngineEnabled,
  isRenderRetentionFadeBiasEnabled,
  isRetentionIntelligenceEnabled,
} from "@/lib/render/render-feature-flags";
import type { CaptionEmphasisAnimation } from "@/lib/render/visual-edit-instructions";
import {
  sanitizeMusicIdForRender,
  sanitizeSfxIdsForRender,
} from "@/lib/audio/public-catalog";
import { segmentSuggestsIntentionalPause } from "@/lib/editing/dead-time-reduction";
import { parseDurationFromProbe } from "@/lib/render/ffmpeg-probe-parse";
import { resolveFfprobeExecutable } from "@/lib/render/ffprobe-resolve";
import { RenderProbeError } from "@/lib/render/render-probe-error";

function absolutePublicAudioPath(projectRoot: string, kind: "music" | "sfx", id: string): string {
  const safe = id.replace(/[^a-z0-9_-]/gi, "");
  return path.join(projectRoot, "public", "audio", kind, `${safe}.mp3`);
}

const execFileAsync = promisify(execFile);

/** Absolute floor for segment lengths (seconds). */
const MIN_SEG_FLOOR = 0.08;
/** Reject probe only below this; shorter sources can still render after timeline scaling. */
const MIN_PROBE_DURATION_SEC = 0.018;

/**
 * User-facing message when FFmpeg/FFprobe cannot read a usable duration (corrupt/unreadable file).
 */
export const RENDER_SOURCE_DURATION_ERROR =
  "This file could not be processed. Try another MP4 or re-upload.";
const FPS = 30;
const OUT_W = 1080;
const OUT_H = 1920;

export type RenderTimelineStage =
  | "preparing_clips"
  | "trimming"
  | "applying_transitions"
  | "applying_captions"
  | "exporting"
  | "uploading"
  | "done";

export type RenderTimelineProgress = {
  stage: RenderTimelineStage;
  detail?: string;
};

export function resolveFfmpegPath(): string {
  const fromEnv = process.env.FFMPEG_BIN?.trim();
  if (fromEnv) return fromEnv;
  if (ffmpeg) return ffmpeg;
  throw new Error(
    "FFmpeg not found. Set FFMPEG_BIN or install ffmpeg-static for your platform.",
  );
}

export { parseDurationFromProbe } from "@/lib/render/ffmpeg-probe-parse";

function hasAudioStream(stderr: string): boolean {
  return /Stream\s+#\d+:\d+.*Audio:/.test(stderr);
}

/** Output timeline positions (seconds) to place short SFX at segment boundaries. */
function computeOutputTransitionTimesSec(params: {
  n: number;
  durs: number[];
  fades: number[];
  allCuts: boolean;
}): number[] {
  const { n, durs, fades, allCuts } = params;
  if (n < 2) return [];
  if (allCuts) {
    let acc = 0;
    const out: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      acc += durs[i] ?? 0;
      out.push(Math.max(0, acc));
    }
    return out;
  }
  const out: number[] = [];
  let runDur = durs[0] ?? 0;
  for (let i = 0; i < n - 1; i++) {
    const fade = fades[i] ?? 0;
    out.push(Math.max(0, runDur - fade));
    runDur = runDur + (durs[i + 1] ?? 0) - fade;
  }
  return out;
}

async function mixLibraryMusicUnderVideo(params: {
  ffmpegBin: string;
  videoPath: string;
  musicAbs: string;
  outPath: string;
  vidDur: number;
  /** Bed gain under dialogue (talking-head uses lower ducking). */
  musicBedGain: number;
  /** Linear gain on original dialogue (0.25–1.5). */
  dialogueGain: number;
}): Promise<void> {
  const { ffmpegBin, videoPath, musicAbs, outPath, vidDur, musicBedGain, dialogueGain } = params;
  const vd = Math.max(MIN_SEG_FLOOR, vidDur);
  const g = Math.max(0.02, Math.min(0.22, musicBedGain));
  const dg = Math.max(0.25, Math.min(1.5, dialogueGain));
  const fc = `[0:a]volume=${dg.toFixed(4)}[a0];[1:a]atrim=duration=${vd.toFixed(4)},asetpts=N/SR/TB,volume=${g.toFixed(4)}[m];[a0][m]amix=inputs=2:duration=first:normalize=0[aout]`;
  await execFileAsync(
    ffmpegBin,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      "-i",
      videoPath,
      "-stream_loop",
      "-1",
      "-i",
      musicAbs,
      "-filter_complex",
      fc,
      "-map",
      "0:v:0",
      "-map",
      "[aout]",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-movflags",
      "+faststart",
      outPath,
    ],
    { maxBuffer: 50 * 1024 * 1024, timeout: 600_000 },
  );
}

async function mixTransitionSfxOnVideo(params: {
  ffmpegBin: string;
  videoPath: string;
  sfxAbsPaths: string[];
  timesSec: number[];
  outPath: string;
}): Promise<void> {
  const { ffmpegBin, videoPath, sfxAbsPaths, timesSec, outPath } = params;
  const K = Math.min(sfxAbsPaths.length, timesSec.length);
  if (K <= 0) return;
  const inputs: string[] = ["-i", videoPath];
  for (let i = 0; i < K; i++) inputs.push("-i", sfxAbsPaths[i]!);
  const parts: string[] = [];
  let cur = "0:a";
  for (let i = 0; i < K; i++) {
    const idx = i + 1;
    const ms = Math.round(Math.max(0, timesSec[i]!) * 1000);
    const sd = `sfxd${i}`;
    const dl = `sfxdl${i}`;
    const mx = `sfxmx${i}`;
    parts.push(`[${idx}:a]atrim=duration=0.35,asetpts=N/SR/TB,volume=0.28[${sd}]`);
    parts.push(`[${sd}]adelay=${ms}|${ms}[${dl}]`);
    parts.push(`[${cur}][${dl}]amix=inputs=2:duration=first:normalize=0[${mx}]`);
    cur = mx;
  }
  const fc = parts.join(";");
  await execFileAsync(
    ffmpegBin,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      ...inputs,
      "-filter_complex",
      fc,
      "-map",
      "0:v:0",
      "-map",
      `[${cur}]`,
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      outPath,
    ],
    { maxBuffer: 80 * 1024 * 1024, timeout: 900_000 },
  );
}

async function probeMedia(ffmpegBin: string, inputPath: string): Promise<{ durationSec: number; hasAudio: boolean }> {
  const base = path.basename(inputPath);
  let ffprobeFailureTail = "";

  const ffprobePath = resolveFfprobeExecutable(ffmpegBin);
  if (ffprobePath) {
    try {
      const rDur = await execFileAsync(
        ffprobePath,
        ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", inputPath],
        { maxBuffer: 4 * 1024 * 1024, timeout: 120_000 },
      );
      const parsed = parseFloat(String(rDur.stdout ?? "").trim());
      if (Number.isFinite(parsed) && parsed >= MIN_PROBE_DURATION_SEC) {
        let hasA = false;
        try {
          const rA = await execFileAsync(
            ffprobePath,
            ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", inputPath],
            { maxBuffer: 512 * 1024, timeout: 60_000 },
          );
          hasA = Boolean(String(rA.stdout ?? "").trim());
        } catch {
          hasA = false;
        }
        console.log("[creatr-render] probe ok (ffprobe)", {
          file: base,
          durationSec: parsed,
          hasAudio: hasA,
        });
        return { durationSec: parsed, hasAudio: hasA };
      }
    } catch (e: unknown) {
      const err = e as { stderr?: string; message?: string };
      const probeErr = `${typeof err.stderr === "string" ? err.stderr : ""}${typeof err.message === "string" ? err.message : ""}`;
      if (probeErr.trim()) {
        ffprobeFailureTail = probeErr.slice(-2500);
        console.warn("[creatr-render] ffprobe stderr", { file: base, tail: probeErr.slice(-800) });
      }
      console.warn("[creatr-render] ffprobe attempt failed", { file: base, err: err.message ?? String(e) });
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
        "100M",
        "-probesize",
        "100M",
        "-i",
        inputPath,
        "-f",
        "null",
        "-",
      ],
      {
        maxBuffer: 20 * 1024 * 1024,
        timeout: 120_000,
      },
    );
    stderr = `${r.stderr ?? ""}${r.stdout ?? ""}`;
  } catch (e: unknown) {
    const err = e as { stderr?: string; stdout?: string };
    stderr = `${typeof err.stderr === "string" ? err.stderr : ""}${typeof err.stdout === "string" ? err.stdout : ""}`;
  }
  const d = parseDurationFromProbe(stderr);
  if (d == null || !Number.isFinite(d) || d < MIN_PROBE_DURATION_SEC) {
    const stderrTail = `${stderr}${ffprobeFailureTail}`.slice(-4000);
    console.error("[creatr-render] probe failed (ffmpeg)", {
      file: base,
      parsedDuration: d,
      stderrTail: stderrTail.slice(-2000),
    });
    throw new RenderProbeError(RENDER_SOURCE_DURATION_ERROR, {
      stderrTail,
      parsedDuration: d == null || !Number.isFinite(d) ? null : d,
      probeStage: stderr.trim() ? "ffmpeg_demux" : "ffprobe_duration",
    });
  }
  console.log("[creatr-render] probe ok (ffmpeg)", {
    file: base,
    durationSec: d,
    hasAudio: hasAudioStream(stderr),
  });
  return { durationSec: d, hasAudio: hasAudioStream(stderr) };
}

function buildMinimalTimelinePlan(outputSpanSec: number): AiEditTimelinePlan {
  const L = Math.max(0.35, outputSpanSec);
  return {
    segments: [
      {
        startSec: 0,
        endSec: L,
        clipPurpose: "Source clip",
        suggestedCutType: "hard cut",
        captionText: "",
        pacingInstruction: "",
        soundMusicInstruction: "",
        transitionSuggestion: "cut",
      },
    ],
    hookMarker: {
      startSec: 0,
      endSec: Math.min(2.5, L * 0.35),
      label: "Hook",
      note: "Auto",
    },
    endingMarker: {
      startSec: Math.max(0, L - Math.min(3, L * 0.3)),
      endSec: L,
      label: "Outro",
      note: "Auto",
    },
  };
}

/**
 * When the source file is shorter than the AI timeline span, scale segment/marker times into [0, sourceDuration]
 * so mapping and trims stay feasible without rewriting the whole pipeline.
 */
function scaleTimelineToShorterOutput(
  timeline: AiEditTimelinePlan,
  planMaxSec: number,
  newMaxSec: number,
): AiEditTimelinePlan {
  if (newMaxSec >= planMaxSec - 0.06 || planMaxSec <= 0) return timeline;
  const r = newMaxSec / planMaxSec;
  const clip = (t: number) => Math.max(0, Math.min(newMaxSec, t * r));
  const segments = timeline.segments
    .map((s) => {
      const a = clip(s.startSec);
      let b = clip(s.endSec);
      if (b <= a + 0.02) b = Math.min(newMaxSec, a + Math.max(0.12, newMaxSec * 0.08));
      return { ...s, startSec: a, endSec: b };
    })
    .sort((x, y) => x.startSec - y.startSec);
  const mk = (m: typeof timeline.hookMarker) => {
    const a = clip(m.startSec);
    let b = clip(m.endSec);
    if (b <= a + 0.02) b = Math.min(newMaxSec, a + 0.35);
    return { ...m, startSec: a, endSec: b };
  };
  return {
    segments,
    hookMarker: mk(timeline.hookMarker),
    endingMarker: mk(timeline.endingMarker),
  };
}

/**
 * Maps AI timeline output coordinates [0, outputTimelineSec] to contiguous source ranges
 * (compresses / samples the full source into the planned output structure).
 */
export function mapTimelineToSourceRanges(params: {
  timeline: AiEditTimelinePlan;
  /** Planned output timeline length in seconds (may equal brief length or scaled-down source length). */
  outputTimelineSec: number;
  sourceDurationSec: number;
  minSegmentSec: number;
}): { srcStart: number; srcEnd: number; segment: EditTimelineSegment }[] {
  const { timeline, outputTimelineSec, sourceDurationSec, minSegmentSec } = params;
  const L = outputTimelineSec;
  const D = sourceDurationSec;
  if (L <= 0) throw new Error("Invalid target length.");
  if (D < 1e-5) throw new Error("Source video is too short to render.");

  const segFloor = Math.min(MIN_SEG_FLOOR, Math.max(MIN_PROBE_DURATION_SEC, D / 5.5));
  const minSeg = Math.min(Math.max(segFloor, minSegmentSec), D * 0.48);

  const eps = 1e-4;
  const out: { srcStart: number; srcEnd: number; segment: EditTimelineSegment }[] = [];
  for (const seg of timeline.segments) {
    const o0 = Math.max(0, Math.min(seg.startSec, L - eps));
    const o1 = Math.max(o0 + eps, Math.min(seg.endSec, L));
    if (o1 - o0 < eps * 10) continue;

    let srcStart = (o0 / L) * D;
    let srcEnd = (o1 / L) * D;
    srcStart = Math.max(0, Math.min(srcStart, D - minSeg));
    srcEnd = Math.max(srcStart + minSeg, Math.min(srcEnd, D));
    out.push({ srcStart, srcEnd, segment: seg });
  }
  return out;
}

/**
 * Clamp each mapped range to the real file duration and enforce a minimum length.
 * Does not force monotonic source time (segments may revisit the same footage).
 */
export function sanitizeSourceRangesForRender(
  ranges: { srcStart: number; srcEnd: number; segment: EditTimelineSegment }[],
  sourceDurationSec: number,
  minSegmentSec: number,
): { srcStart: number; srcEnd: number; segment: EditTimelineSegment }[] {
  const D = sourceDurationSec;
  const dynamicFloor = Math.min(MIN_SEG_FLOOR, Math.max(MIN_PROBE_DURATION_SEC, D / 8));
  const minDur = Math.min(Math.max(dynamicFloor, minSegmentSec), D * 0.48);
  const out: { srcStart: number; srcEnd: number; segment: EditTimelineSegment }[] = [];

  for (const r of ranges) {
    let s = Math.max(0, Math.min(r.srcStart, D - minDur));
    let e = Math.max(s + minDur, Math.min(r.srcEnd, D));
    if (e > D) e = D;
    if (e - s < minDur * 0.9) {
      s = Math.max(0, e - minDur);
    }
    if (e <= s || e - s < dynamicFloor * 0.85) continue;
    out.push({ srcStart: s, srcEnd: e, segment: r.segment });
  }

  return out;
}

/**
 * Tighten each mapped source window to overlapping transcript speech (talking head),
 * trimming dead air at the edges of each planned cut. No-op if no overlap.
 */
export function tightenSourceRangesWithTranscriptSpeech(
  ranges: { srcStart: number; srcEnd: number; segment: EditTimelineSegment }[],
  transcriptSegments: TranscriptSegment[] | undefined,
  sourceDurationSec: number,
  minSegmentSec: number,
  opts?: { aggressive?: boolean },
): { srcStart: number; srcEnd: number; segment: EditTimelineSegment }[] {
  if (!transcriptSegments?.length) return ranges;
  const D = sourceDurationSec;
  const dynamicFloor = Math.min(MIN_SEG_FLOOR, Math.max(MIN_PROBE_DURATION_SEC, D / 8));
  const minDur = Math.min(Math.max(dynamicFloor, minSegmentSec), D * 0.48);
  return ranges.map((r) => {
    const overlapping = transcriptSegments.filter((t) => t.end > r.srcStart && t.start < r.srcEnd);
    if (overlapping.length === 0) return r;
    const intentional = segmentSuggestsIntentionalPause(r.segment);
    const floorMult = intentional ? 0.92 : opts?.aggressive ? 0.84 : 0.92;
    const edgePad = intentional ? 0 : opts?.aggressive ? 0.06 : 0;
    const s = Math.max(r.srcStart, Math.min(...overlapping.map((t) => t.start)));
    const e = Math.min(r.srcEnd, Math.max(...overlapping.map((t) => t.end)));
    if (!Number.isFinite(s) || !Number.isFinite(e) || e - s < minDur * floorMult) return r;
    let s2 = Math.max(0, Math.min(s, D - minDur));
    let e2 = Math.max(s2 + minDur, Math.min(e, D));
    if (edgePad > 0 && e2 - s2 - 2 * edgePad >= minDur * 0.88) {
      s2 = Math.min(s2 + edgePad, e2 - minDur);
      e2 = Math.max(e2 - edgePad, s2 + minDur);
    }
    return { ...r, srcStart: s2, srcEnd: e2 };
  });
}

function talkingHeadEmphasisZoomFactor(segment: EditTimelineSegment, talkingHeadMode: boolean): number {
  if (!talkingHeadMode) return 1;
  const blob = `${segment.clipPurpose} ${segment.pacingInstruction} ${segment.suggestedCutType} ${segment.captionText}`.toLowerCase();
  if (/zoom|emphas|key word|keyword|punch|beat|stat|number|definition|\ball caps\b/.test(blob)) return 1.048;
  return 1;
}

export type TransitionKind = "cut" | "fade" | "whip";

function rangesOverlap(a0: number, a1: number, b0: number, b1: number): boolean {
  return Math.max(a0, b0) < Math.min(a1, b1);
}

export function classifySegmentTransition(seg: EditTimelineSegment, preset: EditStylePresetId): TransitionKind {
  const t = `${seg.transitionSuggestion} ${seg.suggestedCutType} ${seg.pacingInstruction}`.toLowerCase();
  if (/whip|swipe|slide|blur|pan|whoosh|bump|flash|zoom/.test(t)) return "whip";
  if (/fade|dissolve|cross|dip|soft|blend|gentle|dissolve/.test(t)) return "fade";
  if (/jump|smash|hard|snap|straight cut|^cut\b|match cut|hard cut|jump cut/.test(t)) return "cut";
  if (/l-cut|j-cut|continuity|invisible|straight/.test(t)) return "cut";

  if (preset === "luxury" || preset === "cinematic") {
    return "fade";
  }
  if (preset === "documentary") {
    if (/fade|dissolve|time|chapter|location|flashback|another/.test(t)) return "fade";
    return "cut";
  }
  if (preset === "comedy_skit" || preset === "fast_social_reel" || preset === "product") {
    return "cut";
  }
  if (preset === "talking_head") {
    if (/fade|dissolve|soft|smooth|dissolve/.test(t)) return "fade";
    return "cut";
  }
  if (preset === "travel_vlog") {
    if (/fade|dissolve|soft|smooth/.test(t)) return "fade";
    return "cut";
  }
  return "cut";
}

function xfadeVisualName(kind: TransitionKind): string {
  if (kind === "whip") return "slideleft";
  return "fade";
}

function fadeDurationSec(kind: TransitionKind, scale: number): number {
  const s = Math.max(0.35, Math.min(2, scale));
  let base: number;
  if (kind === "cut") base = 0.045;
  else if (kind === "whip") base = 0.16;
  else base = 0.28;
  return Math.max(0.028, base * s);
}

function fadeDurationForRender(kind: TransitionKind, scale: number, preset: EditStylePresetId): number {
  let d = fadeDurationSec(kind, scale);
  if (preset === "luxury" || preset === "cinematic") {
    if (kind === "fade") d *= 1.22;
    if (kind === "whip") d *= 0.92;
  }
  if (preset === "documentary") {
    if (kind === "fade") d *= 1.08;
    if (kind === "whip") d *= 0.75;
  }
  if (preset === "comedy_skit" || preset === "fast_social_reel") {
    d *= 0.8;
  }
  if (preset === "travel_vlog") {
    if (kind === "fade") d *= 1.05;
  }
  if (preset === "talking_head") {
    d *= 0.86;
  }
  return Math.max(0.028, Math.min(0.9, d));
}

function hookZoomFactor(preset: EditStylePresetId, timeline: AiEditTimelinePlan): number {
  const seg0 = timeline.segments[0];
  if (!seg0) return 1;
  const h = timeline.hookMarker;
  const overlaps =
    Number.isFinite(h.startSec) &&
    Number.isFinite(h.endSec) &&
    h.endSec > h.startSec &&
    h.startSec < seg0.endSec &&
    h.endSec > seg0.startSec;

  switch (preset) {
    case "comedy_skit":
    case "fast_social_reel":
      return overlaps ? 1.1 : 1.07;
    case "travel_vlog":
    case "product":
      return overlaps ? 1.06 : 1.045;
    case "talking_head":
      return overlaps ? 1.055 : 1.04;
    case "cinematic":
    case "luxury":
      return overlaps ? 1.028 : 1;
    case "documentary":
      return overlaps ? 1.02 : 1;
    default:
      return 1;
  }
}

function buildScaleCropFps(zoom: number): string {
  if (!Number.isFinite(zoom) || zoom <= 1.001) {
    return (
      `scale=${OUT_W}:${OUT_H}:force_original_aspect_ratio=increase:flags=lanczos,` +
      `crop=${OUT_W}:${OUT_H}:(iw-${OUT_W})/2:(ih-${OUT_H})/2,` +
      "setsar=1," +
      `fps=${FPS}`
    );
  }
  const sw = Math.round(OUT_W * zoom);
  const sh = Math.round(OUT_H * zoom);
  return (
    `scale=${sw}:${sh}:force_original_aspect_ratio=increase:flags=lanczos,` +
    `crop=${OUT_W}:${OUT_H}:(iw-${OUT_W})/2:(ih-${OUT_H})/2,` +
    "setsar=1," +
    `fps=${FPS}`
  );
}

async function encodeTrimmedSegment(params: {
  ffmpegBin: string;
  sourcePath: string;
  srcStart: number;
  dur: number;
  outSeg: string;
  hasAudio: boolean;
  vfPrimary: string;
  vfFallback: string;
}): Promise<void> {
  const { ffmpegBin, sourcePath, srcStart, dur, outSeg, hasAudio, vfPrimary, vfFallback } = params;

  const run = async (vf: string) => {
    if (hasAudio) {
      await execFileAsync(
        ffmpegBin,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-nostdin",
          "-y",
          "-ss",
          String(srcStart),
          "-i",
          sourcePath,
          "-t",
          String(dur),
          "-vf",
          vf,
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
          "-b:a",
          "128k",
          "-ac",
          "2",
          outSeg,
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
          "-ss",
          String(srcStart),
          "-i",
          sourcePath,
          "-t",
          String(dur),
          "-filter_complex",
          `[0:v]${vf}[v];anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${dur}[a]`,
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
          outSeg,
        ],
        { maxBuffer: 50 * 1024 * 1024, timeout: 600_000 },
      );
    }
  };

  try {
    await run(vfPrimary);
  } catch {
    await run(vfFallback);
  }
}

/** Extends clip with frozen last frame + trailing silence (concat-safe). Returns false → caller keeps `inPath`. */
async function appendFreezePauseToClip(params: {
  ffmpegBin: string;
  inPath: string;
  outPath: string;
  pauseSec: number;
}): Promise<boolean> {
  const { ffmpegBin, inPath, outPath } = params;
  const ps = Math.min(0.85, Math.max(0.08, params.pauseSec));
  const pad = ps.toFixed(4);
  const fc = `[0:v]tpad=stop_mode=clone:stop_duration=${pad}[v];[0:a]apad=pad_dur=${pad}[a]`;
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
        inPath,
        "-filter_complex",
        fc,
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
        "-movflags",
        "+faststart",
        outPath,
      ],
      { maxBuffer: 50 * 1024 * 1024, timeout: 600_000 },
    );
    return true;
  } catch {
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
          inPath,
          "-vf",
          `tpad=stop_mode=clone:stop_duration=${pad}`,
          "-an",
          "-c:v",
          "libx264",
          "-preset",
          "fast",
          "-crf",
          "23",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
          outPath,
        ],
        { maxBuffer: 50 * 1024 * 1024, timeout: 600_000 },
      );
      return true;
    } catch {
      return false;
    }
  }
}

function escapeAssText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\r?\n/g, "\\N");
}

function buildCaptionDialogueBody(
  cap: string,
  emphasisWord: string | null,
  editStylePreset: EditStylePresetId,
  forceBoldCaps: boolean,
  styleName: string,
  emphasisMotion?: CaptionEmphasisAnimation | null,
): string {
  const escapedFull = escapeAssText(cap);
  if (!emphasisWord) {
    return forceBoldCaps && styleName === "Default" ? `{\\b1}${escapedFull}{\\b0}` : escapedFull;
  }
  const lower = cap.toLowerCase();
  const ew = emphasisWord.trim();
  const idx = lower.indexOf(ew.toLowerCase());
  if (idx < 0) {
    return forceBoldCaps && styleName === "Default" ? `{\\b1}${escapedFull}{\\b0}` : escapedFull;
  }
  const pre = escapeAssText(cap.slice(0, idx));
  const mid = escapeAssText(cap.slice(idx, idx + ew.length));
  const post = escapeAssText(cap.slice(idx + ew.length));
  let tagOpen = "{\\b1\\1c&H00E6F2FF&}";
  const tagClose = "{\\r}";
  if (editStylePreset === "comedy_skit" || editStylePreset === "fast_social_reel") {
    tagOpen = "{\\b1\\1c&H0000FFFF&\\fscx108\\fscy108}";
  } else if (editStylePreset === "talking_head") {
    tagOpen = "{\\b1\\1c&H00FFEECC&}";
  } else if (editStylePreset === "cinematic" || editStylePreset === "luxury") {
    tagOpen = "{\\i1\\1c&H00DDDDDD&}";
  } else if (editStylePreset === "documentary") {
    tagOpen = "{\\b1\\1c&H00E8F4FF&}";
  }
  if (emphasisMotion === "pop") {
    tagOpen = tagOpen.replace(/\}$/, "\\t(0,140,\\fscx118\\fscy118)\\t(140,300,\\fscx100\\fscy100)}");
  } else if (emphasisMotion === "fade") {
    tagOpen = tagOpen.replace(/\}$/, "\\alpha&H55&\\t(0,420,\\alpha&H00&)}");
  } else if (emphasisMotion === "slow_fade") {
    tagOpen = tagOpen.replace(/\}$/, "\\alpha&H80&\\t(0,780,\\alpha&H00&)}");
  }
  const inner = `${pre}${tagOpen}${mid}${tagClose}${post}`;
  if (forceBoldCaps && styleName === "Default") return `{\\b1}${inner}{\\b0}`;
  return inner;
}

function assTimestamp(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const cs = Math.floor((s % 1) * 100 + 0.5);
  const whole = Math.floor(s);
  return `${h}:${String(m).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

export function buildAssForTimeline(params: {
  ranges: { srcStart: number; srcEnd: number; segment: EditTimelineSegment }[];
  fadeDurations: number[];
  caption: Pick<RenderStyleFromPreset, "captionFontSize" | "captionMarginV" | "captionOutline" | "captionShadow">;
  editStylePreset: EditStylePresetId;
  hookMarker: AiEditTimelinePlan["hookMarker"];
  endingMarker: AiEditTimelinePlan["endingMarker"];
  /** Optional per-segment keyword for inline ASS emphasis (advanced captions path). */
  emphasisWords?: (string | null)[] | null;
  /** Optional per-segment motion on the emphasized word (requires `emphasisWords`). */
  emphasisMotions?: (CaptionEmphasisAnimation | null | undefined)[] | null;
  /** Extra output seconds appended after each segment trim (e.g. pause_before_reveal). */
  segmentExtraOutputSec?: number[] | null;
  /** When set, replaces first segment caption line for burn-in. */
  preferredHookCaption?: string | null;
}): string {
  const {
    ranges,
    fadeDurations,
    caption,
    editStylePreset,
    hookMarker,
    endingMarker,
    emphasisWords,
    emphasisMotions,
    segmentExtraOutputSec,
    preferredHookCaption,
  } = params;
  const { captionFontSize: fs, captionMarginV: mv, captionOutline: ol, captionShadow: sh } = caption;
  const hookFs = Math.min(42, fs + 6);
  const endFs = Math.max(18, fs - 2);
  const forceBoldCaps = editStylePreset === "comedy_skit" || editStylePreset === "fast_social_reel";

  const lines: string[] = [
    "[Script Info]",
    "Title: Creatr timeline captions",
    "ScriptType: v4.00+",
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,Arial,${fs},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${ol},${sh},2,56,56,${mv},1`,
    `Style: Hook,Arial,${hookFs},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${ol + 1},${sh + 1},2,56,56,${Math.max(120, mv - 18)},1`,
    `Style: Ending,Arial,${endFs},&H00E8E8E8,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,${Math.max(1, ol - 1)},${sh},2,56,56,${mv + 12},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  let t = 0;
  for (let k = 0; k < ranges.length; k++) {
    const { segment } = ranges[k];
    const baseDur = ranges[k].srcEnd - ranges[k].srcStart;
    const extra = segmentExtraOutputSec?.[k] ?? 0;
    const dur = baseDur + extra;
    const cap =
      k === 0 && preferredHookCaption?.trim()
        ? preferredHookCaption.trim()
        : segment.captionText?.trim();
    if (cap && cap !== "—") {
      const end = Math.max(t + 0.35, t + dur - 0.02);
      let styleName = "Default";
      if (rangesOverlap(t, end, hookMarker.startSec, hookMarker.endSec)) styleName = "Hook";
      else if (rangesOverlap(t, end, endingMarker.startSec, endingMarker.endSec)) styleName = "Ending";

      const escaped = escapeAssText(cap);
      const emph = emphasisWords?.[k] ?? null;
      const motionRaw = emphasisMotions?.[k];
      const motion =
        motionRaw === "pop" || motionRaw === "fade" || motionRaw === "slow_fade" ? motionRaw : null;
      const text = emph
        ? buildCaptionDialogueBody(cap, emph, editStylePreset, forceBoldCaps, styleName, motion)
        : forceBoldCaps && styleName === "Default"
          ? `{\\b1}${escaped}{\\b0}`
          : escaped;
      lines.push(`Dialogue: 0,${assTimestamp(t)},${assTimestamp(end)},${styleName},,0,0,0,,${text}`);
    }
    if (k < ranges.length - 1) {
      const fd = fadeDurations[k] ?? 0;
      t += dur - fd;
    } else {
      t += dur;
    }
  }

  return lines.join("\n");
}

export async function renderTimelineToMp4(params: {
  workDir: string;
  sourcePath: string;
  timeline: AiEditTimelinePlan;
  lengthSec: BriefLengthSec;
  editStylePreset: EditStylePresetId;
  includePlaceholderMusic: boolean;
  /** Resolved on server from whitelisted id under `public/audio/music/`. */
  audioMusicId?: string | null;
  /** Resolved on server from whitelisted ids under `public/audio/sfx/`. */
  audioSfxIds?: string[];
  /** Project root (Next.js cwd) for resolving `public/audio/...`. */
  projectRoot?: string;
  /** Whisper lines — used to trim dead air at cut boundaries for talking-head edits. */
  transcriptSegments?: TranscriptSegment[] | null;
  /** Optional; with preset determines talking-head render path (music duck, transcript trim). */
  editingPrompt?: string | null;
  /** Optional; when decision engine is on, informs zoom + caption emphasis heuristics. */
  aiDirectorPlan?: AiDirectorPlan | null;
  /** Optional; informs viral psychology edit instructions when enabled. */
  videoAnalysis?: VideoAnalysis | null;
  /** Optional; first-segment caption burn-in + timeline bias when generating. */
  selectedHookLine?: string | null;
  /** Creator Control Panel — caption/audio/intensity/dead-time/feature toggles. */
  creatorRenderControls?: CreatorRenderControls | null;
  onProgress: (p: RenderTimelineProgress) => void;
}): Promise<{ outputPath: string }> {
  const ffmpegBin = resolveFfmpegPath();
  const {
    workDir,
    sourcePath,
    timeline,
    lengthSec,
    includePlaceholderMusic,
    onProgress,
    editStylePreset,
    audioMusicId: rawMusicId,
    audioSfxIds: rawSfxIds,
    projectRoot = process.cwd(),
    transcriptSegments: rawTranscript,
    editingPrompt: rawEditingPrompt,
    aiDirectorPlan: rawDirectorPlan,
    videoAnalysis: rawVideoAnalysis,
    selectedHookLine: rawSelectedHookLine,
    creatorRenderControls: rawCreatorControls,
  } = params;
  const creator = coerceCreatorRenderControls(rawCreatorControls ?? undefined);
  const baseStyle = renderStyleOptionsFromPreset(editStylePreset);
  const style = renderStyleWithCreator(baseStyle, creator);
  const { fade: fadeIntensityMul, decisionZoom: decisionZoomIntensityMul } = creatorIntensityMultipliers(creator.renderIntensity);
  const audioMusicId = sanitizeMusicIdForRender(rawMusicId ?? null);
  const audioSfxIds = sanitizeSfxIdsForRender(rawSfxIds ?? []);
  const talkingHeadMode = isTalkingHeadEditContext(editStylePreset, typeof rawEditingPrompt === "string" ? rawEditingPrompt : "");
  const transcriptSegments = Array.isArray(rawTranscript) ? rawTranscript : undefined;
  const aiDirectorPlan = rawDirectorPlan && typeof rawDirectorPlan === "object" ? rawDirectorPlan : null;
  const videoAnalysis = rawVideoAnalysis && typeof rawVideoAnalysis === "object" ? rawVideoAnalysis : null;
  const musicBase = talkingHeadMode ? 0.055 : 0.14;
  const musicRel = Math.max(0, Math.min(1, creator.musicVolumePercent / 100));
  const musicBedGain = Math.max(0.02, Math.min(0.22, musicBase * (0.35 + 0.65 * musicRel)));
  const dialogueGain = Math.max(0.25, Math.min(1.5, creator.dialogueVolumePercent / 100));
  const sineBedGainBase = talkingHeadMode ? 0.032 : 0.06;
  const sineBedGain = sineBedGainBase * (0.35 + 0.65 * musicRel);

  onProgress({ stage: "preparing_clips", detail: "Probing source" });
  const { durationSec: sourceDuration, hasAudio } = await probeMedia(ffmpegBin, sourcePath);
  onProgress({
    stage: "preparing_clips",
    detail: `Validated source — ${sourceDuration.toFixed(2)}s`,
  });

  const planLen = Number(lengthSec);
  let timelineForRender = timeline;
  let outputTimelineSec = planLen;
  if (sourceDuration + 0.05 < planLen) {
    timelineForRender = scaleTimelineToShorterOutput(timeline, planLen, sourceDuration);
    outputTimelineSec = sourceDuration;
  }

  const segTrimMin = Math.max(MIN_PROBE_DURATION_SEC, Math.min(style.minSegmentSec, sourceDuration / 80));

  let ranges = mapTimelineToSourceRanges({
    timeline: timelineForRender,
    outputTimelineSec,
    sourceDurationSec: sourceDuration,
    minSegmentSec: style.minSegmentSec,
  });
  if (ranges.length === 0) {
    const span = Math.min(outputTimelineSec, sourceDuration);
    timelineForRender = buildMinimalTimelinePlan(span);
    outputTimelineSec = span;
    ranges = mapTimelineToSourceRanges({
      timeline: timelineForRender,
      outputTimelineSec,
      sourceDurationSec: sourceDuration,
      minSegmentSec: style.minSegmentSec,
    });
  }
  if (ranges.length === 0) {
    throw new Error("No mappable timeline segments (check segment times vs. target length).");
  }
  ranges = sanitizeSourceRangesForRender(ranges, sourceDuration, style.minSegmentSec);
  const envDead = isDeadTimeRemovalV1Enabled();
  const deadTimeV1 = envDead || creator.deadTimeRemoval;
  const tightenWithTranscript =
    Boolean(transcriptSegments?.length) &&
    (talkingHeadMode ||
      (deadTimeV1 && (editStylePreset === "talking_head" || editStylePreset === "fast_social_reel")));
  if (tightenWithTranscript && transcriptSegments?.length) {
    const aggressiveSilence =
      (isRetentionIntelligenceEnabled() && editStylePreset === "talking_head") ||
      (deadTimeV1 && (editStylePreset === "talking_head" || editStylePreset === "fast_social_reel"));
    ranges = tightenSourceRangesWithTranscriptSpeech(
      ranges,
      transcriptSegments,
      sourceDuration,
      style.minSegmentSec,
      aggressiveSilence ? { aggressive: true } : undefined,
    );
  }
  if (ranges.length === 0) {
    const span = Math.min(outputTimelineSec, sourceDuration);
    timelineForRender = buildMinimalTimelinePlan(span);
    outputTimelineSec = span;
    ranges = mapTimelineToSourceRanges({
      timeline: timelineForRender,
      outputTimelineSec,
      sourceDurationSec: sourceDuration,
      minSegmentSec: style.minSegmentSec,
    });
    ranges = sanitizeSourceRangesForRender(ranges, sourceDuration, style.minSegmentSec);
  }
  const n = ranges.length;
  if (n === 0) throw new Error("No valid timeline segments after clamping to your source duration.");

  let editDecisions: VisualEditInstruction[] = [];
  let emphasisWords: (string | null)[] | null = null;
  let emphasisMotions: (CaptionEmphasisAnimation | undefined)[] | null = null;
  if (isRenderDecisionEngineEnabled()) {
    try {
      editDecisions = buildEditDecisions(
        {
          timeline: timelineForRender,
          editStylePreset,
          transcriptSegments,
          editingPrompt: typeof rawEditingPrompt === "string" ? rawEditingPrompt : null,
          aiDirectorPlan,
          videoAnalysis,
        },
        { viralPsychologyLayer: creator.viralPsychology },
      );
      if (creator.advancedCaptions) {
        emphasisWords = emphasisWordsFromDecisions(n, editDecisions);
        emphasisMotions = emphasisAnimationsFromDecisions(n, editDecisions);
      }
    } catch {
      editDecisions = [];
      emphasisWords = null;
      emphasisMotions = null;
    }
  }

  const hookLine =
    typeof rawSelectedHookLine === "string" && rawSelectedHookLine.trim().length > 0
      ? rawSelectedHookLine.trim()
      : null;
  let wordsForAss = emphasisWords;
  if (hookLine && wordsForAss) {
    const w = pickEmphasisWord(hookLine);
    if (w) {
      wordsForAss = [...wordsForAss];
      wordsForAss[0] = w;
    }
  }

  const kinds: TransitionKind[] = [];
  const fades: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const seg = ranges[i].segment;
    const kind = classifySegmentTransition(seg, editStylePreset);
    kinds.push(kind);
    let fd = fadeDurationForRender(kind, style.fadeDurationScale, editStylePreset);
    if (/dissolve|cross/.test(`${seg.transitionSuggestion} ${seg.suggestedCutType}`.toLowerCase())) {
      fd = Math.min(0.92, fd * 1.14);
    }
    if (isRenderRetentionFadeBiasEnabled() && talkingHeadMode && transcriptSegments?.length) {
      fd *= 0.92;
    }
    fd *= fadeIntensityMul;
    fades.push(Math.max(0.028, fd));
  }

  const hookZ0 = hookZoomFactor(editStylePreset, timelineForRender);
  const vfBaseline = buildScaleCropFps(1);

  onProgress({ stage: "trimming", detail: `Extracting ${n} segments (timeline + ${editStylePreset})` });
  const segmentPaths: string[] = [];
  for (let i = 0; i < n; i++) {
    const { srcStart, srcEnd } = ranges[i];
    const dur = Math.max(segTrimMin, srcEnd - srcStart);
    const outSeg = path.join(workDir, `seg-${String(i).padStart(3, "0")}.mp4`);
    onProgress({ stage: "trimming", detail: `Segment ${i + 1}/${n}` });

    const emphasis = talkingHeadEmphasisZoomFactor(ranges[i].segment, talkingHeadMode);
    const rawDecisionZoom = editDecisions.length ? zoomMultiplierForSegment(i, editDecisions) : 1;
    const decisionZoom = 1 + (rawDecisionZoom - 1) * decisionZoomIntensityMul;
    const zoom = Math.min(1.12, (i === 0 ? hookZ0 : 1) * emphasis * decisionZoom);
    const vfPrimary = buildScaleCropFps(zoom);

    await encodeTrimmedSegment({
      ffmpegBin,
      sourcePath,
      srcStart,
      dur,
      outSeg,
      hasAudio,
      vfPrimary,
      vfFallback: vfBaseline,
    });

    segmentPaths.push(outSeg);
  }

  const segmentExtraOutputSec: number[] = Array.from({ length: n }, () => 0);
  const pauseBySeg = new Map<number, number>();
  for (const d of editDecisions) {
    if (d.type !== "pause_before_reveal") continue;
    const i = d.segmentIndex;
    if (i < 0 || i >= n) continue;
    const hint = d.durationHintSec;
    const ps = Math.min(
      0.85,
      Math.max(0.08, typeof hint === "number" && Number.isFinite(hint) ? hint : 0.45),
    );
    pauseBySeg.set(i, Math.max(pauseBySeg.get(i) ?? 0, ps));
  }
  if (pauseBySeg.size > 0) {
    onProgress({ stage: "trimming", detail: "Applying pause-before-reveal (when supported)" });
  }
  for (const [i, ps] of pauseBySeg) {
    const inPath = segmentPaths[i]!;
    const outPause = path.join(workDir, `seg-${String(i).padStart(3, "0")}-pause.mp4`);
    const ok = await appendFreezePauseToClip({ ffmpegBin, inPath, outPath: outPause, pauseSec: ps });
    if (ok) {
      segmentPaths[i] = outPause;
      segmentExtraOutputSec[i] = ps;
    }
  }

  const durs: number[] = ranges.map((r) => Math.max(segTrimMin, r.srcEnd - r.srcStart));
  for (let i = 0; i < n; i++) durs[i] += segmentExtraOutputSec[i] ?? 0;

  const allCuts = kinds.every((k) => k === "cut");

  const concatList = path.join(workDir, "concat.txt");
  const preSubsPath = path.join(workDir, "pre-subs.mp4");
  const assPath = path.join(workDir, "captions.ass");
  const outFinal = path.join(workDir, "final.mp4");

  const writeConcatList = async () => {
    const lines = segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n");
    await fs.writeFile(concatList, lines, "utf8");
  };

  const concatStraightToPreSubs = async () => {
    onProgress({ stage: "applying_transitions", detail: "Concatenating segments (straight cuts)" });
    await writeConcatList();
    await execFileAsync(
      ffmpegBin,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        concatList,
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "23",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        preSubsPath,
      ],
      { maxBuffer: 50 * 1024 * 1024, timeout: 600_000 },
    );
  };

  let joinedWithXfade = false;
  if (allCuts || n === 1) {
    await concatStraightToPreSubs();
  } else {
    onProgress({ stage: "applying_transitions", detail: "Applying AI timeline transitions" });
    const inputs: string[] = [];
    for (const p of segmentPaths) {
      inputs.push("-i", p);
    }

    const fcParts: string[] = [];
    let vLabel = "0:v";
    let aLabel = "0:a";
    let runDur = durs[0];

    for (let i = 0; i < n - 1; i++) {
      const fade = fades[i];
      const kind = kinds[i];
      const xName = xfadeVisualName(kind);
      const offset = runDur - fade;
      const next = i + 1;
      const outV = `xv${i}`;
      const outA = `xa${i}`;
      fcParts.push(
        `[${vLabel}][${next}:v]xfade=transition=${xName}:duration=${fade.toFixed(4)}:offset=${offset.toFixed(4)}[${outV}]`,
      );
      fcParts.push(`[${aLabel}][${next}:a]acrossfade=d=${fade.toFixed(4)}[${outA}]`);
      vLabel = outV;
      aLabel = outA;
      runDur = runDur + durs[next] - fade;
    }

    try {
      await execFileAsync(
        ffmpegBin,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-nostdin",
          "-y",
          ...inputs,
          "-filter_complex",
          fcParts.join(";"),
          "-map",
          `[${vLabel}]`,
          "-map",
          `[${aLabel}]`,
          "-c:v",
          "libx264",
          "-preset",
          "fast",
          "-crf",
          "23",
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-movflags",
          "+faststart",
          preSubsPath,
        ],
        { maxBuffer: 80 * 1024 * 1024, timeout: 900_000 },
      );
      joinedWithXfade = true;
    } catch {
      await concatStraightToPreSubs();
    }
  }

  let nextInput = preSubsPath;

  let stderrProbe = "";
  try {
    const r = await execFileAsync(ffmpegBin, ["-hide_banner", "-i", preSubsPath, "-f", "null", "-"], {
      maxBuffer: 20 * 1024 * 1024,
      timeout: 120_000,
    });
    stderrProbe = `${r.stderr ?? ""}${r.stdout ?? ""}`;
  } catch (e: unknown) {
    const err = e as { stderr?: string };
    stderrProbe = typeof err.stderr === "string" ? err.stderr : "";
  }
  const vidDurForAudio = parseDurationFromProbe(stderrProbe) ?? 1;

  let musicAbs: string | null = null;
  if (audioMusicId) {
    const p = absolutePublicAudioPath(projectRoot, "music", audioMusicId);
    try {
      await fs.access(p);
      musicAbs = p;
    } catch {
      musicAbs = null;
    }
  }

  if (musicAbs) {
    try {
      onProgress({ stage: "exporting", detail: "Mixing library music bed" });
      const withLibMusic = path.join(workDir, "with-lib-music.mp4");
      await mixLibraryMusicUnderVideo({
        ffmpegBin,
        videoPath: preSubsPath,
        musicAbs,
        outPath: withLibMusic,
        vidDur: vidDurForAudio,
        musicBedGain,
        dialogueGain,
      });
      nextInput = withLibMusic;
    } catch {
      /* continue without library music */
    }
  }

  if (nextInput === preSubsPath && includePlaceholderMusic) {
    onProgress({ stage: "exporting", detail: "Mixing placeholder music bed" });
    const musicPath = path.join(workDir, "with-music.mp4");
    const sineDur = Math.min(600, Math.max(1, vidDurForAudio + 0.5));

    await execFileAsync(
      ffmpegBin,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-y",
        "-i",
        preSubsPath,
        "-f",
        "lavfi",
        "-i",
        `sine=f=247:d=${sineDur.toFixed(3)}`,
        "-filter_complex",
        `[0:a]volume=${dialogueGain.toFixed(4)}[a0];[1:a]volume=${sineBedGain.toFixed(4)}[a1];[a0][a1]amix=inputs=2:duration=first[aout]`,
        "-map",
        "0:v",
        "-map",
        "[aout]",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-movflags",
        "+faststart",
        musicPath,
      ],
      { maxBuffer: 50 * 1024 * 1024, timeout: 600_000 },
    );
    nextInput = musicPath;
  }

  const sfxAbsResolved: string[] = [];
  for (const id of audioSfxIds) {
    const sfxPath = absolutePublicAudioPath(projectRoot, "sfx", id);
    try {
      await fs.access(sfxPath);
      sfxAbsResolved.push(sfxPath);
    } catch {
      /* skip missing */
    }
  }

  if (sfxAbsResolved.length > 0 && n >= 2) {
    const times = computeOutputTransitionTimesSec({
      n,
      durs,
      fades,
      allCuts: !joinedWithXfade,
    });
    const K = Math.min(sfxAbsResolved.length, times.length);
    if (K > 0) {
      try {
        let stderrA = "";
        try {
          const r = await execFileAsync(ffmpegBin, ["-hide_banner", "-i", nextInput, "-f", "null", "-"], {
            maxBuffer: 20 * 1024 * 1024,
            timeout: 120_000,
          });
          stderrA = `${r.stderr ?? ""}${r.stdout ?? ""}`;
        } catch (e: unknown) {
          const err = e as { stderr?: string };
          stderrA = typeof err.stderr === "string" ? err.stderr : "";
        }
        if (hasAudioStream(stderrA)) {
          onProgress({ stage: "exporting", detail: "Layering transition sound effects" });
          const afterSfx = path.join(workDir, "with-sfx.mp4");
          await mixTransitionSfxOnVideo({
            ffmpegBin,
            videoPath: nextInput,
            sfxAbsPaths: sfxAbsResolved.slice(0, K),
            timesSec: times.slice(0, K),
            outPath: afterSfx,
          });
          nextInput = afterSfx;
        }
      } catch {
        /* continue without SFX */
      }
    }
  }

  onProgress({ stage: "applying_captions", detail: "Burning captions (timeline + markers)" });
  const fadeForAss = joinedWithXfade ? fades : fades.map(() => 0);
  const assBody = buildAssForTimeline({
    ranges,
    fadeDurations: fadeForAss,
    caption: {
      captionFontSize: style.captionFontSize,
      captionMarginV: style.captionMarginV,
      captionOutline: style.captionOutline,
      captionShadow: style.captionShadow,
    },
    editStylePreset,
    hookMarker: timelineForRender.hookMarker,
    endingMarker: timelineForRender.endingMarker,
    emphasisWords: wordsForAss ?? undefined,
    emphasisMotions: emphasisMotions ?? undefined,
    segmentExtraOutputSec,
    preferredHookCaption: hookLine,
  });
  await fs.writeFile(assPath, assBody, "utf8");

  const assForFfmpeg = assPath.replace(/\\/g, "/").replace(":", "\\:");
  onProgress({ stage: "exporting", detail: "Encoding final vertical master" });
  await execFileAsync(
    ffmpegBin,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      "-i",
      nextInput,
      "-vf",
      `subtitles='${assForFfmpeg}':charenc=UTF-8`,
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "23",
      "-c:a",
      "copy",
      "-movflags",
      "+faststart",
      outFinal,
    ],
    { maxBuffer: 50 * 1024 * 1024, timeout: 600_000 },
  );

  if (isQualityScoringEnabled()) {
    try {
      await evaluateRenderQuality({
        outputPath: outFinal,
        timeline: timelineForRender,
        transcriptSegments: transcriptSegments ?? null,
        targetLengthSec: lengthSec,
        editStylePreset,
        ffmpegBin,
        videoAnalysis,
      });
    } catch {
      /* optional QA must not fail export */
    }
  }

  onProgress({ stage: "done", detail: "Render complete" });
  return { outputPath: outFinal };
}
