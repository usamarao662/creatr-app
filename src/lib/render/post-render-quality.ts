/**
 * Post-render quality: heuristic scores from timeline + transcript shape, optional duration check.
 * Non-fatal; gated by CREATR_QUALITY_SCORING or CREATR_POST_RENDER_QA (see render-feature-flags).
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { AiEditTimelinePlan, BriefLengthSec, TranscriptSegment, VideoAnalysis } from "@/lib/project/brief";
import type { EditStylePresetId } from "@/lib/project/edit-style-presets";
import { computeHeuristicQualityScores, type HeuristicQualityScores } from "@/lib/render/retention-story-intelligence";
import { isQualityScoringEnabled } from "@/lib/render/render-feature-flags";
import { parseDurationFromProbe } from "@/lib/render/ffmpeg-probe-parse";

const execFileAsync = promisify(execFile);

export type RenderQualityReport = {
  ok: boolean;
  notes: string[];
  scores?: HeuristicQualityScores;
  suggestions?: string[];
  outputDurationSec?: number | null;
};

function buildSuggestions(scores: HeuristicQualityScores, preset: EditStylePresetId): string[] {
  const s: string[] = [];
  if (scores.hookStrength < 0.55) {
    s.push("Open with a clearer tension, question, or payoff tease in the first caption.");
  }
  if (scores.deadTimeRatio > 0.35) {
    s.push("Transcript shows long gaps — tighten cuts where pacingInstruction does not call for an intentional pause.");
  }
  if (scores.pacingVariance < 0.28 && (preset === "fast_social_reel" || preset === "comedy_skit")) {
    s.push("Emotional energy variance is low — vary line energy and shorten beats on high-intensity lines.");
  }
  if (scores.pacingQuality < 0.42) {
    s.push("Segment lengths look too uniform or chaotic — vary shot duration with speech rhythm (shorter when energetic, longer on emotional holds).");
  }
  if (scores.captionDensity < 0.45 && preset === "talking_head") {
    s.push("Low on-screen text density — add more caption beats where they clarify emotion or curiosity.");
  }
  if (scores.curiosityFlow < 0.5) {
    s.push("Strengthen curiosity flow: unanswered questions, delayed reveals, or a mid-piece tension beat in clipPurpose / pacingInstruction.");
  }
  if (scores.soundPacingAlignment < 0.38) {
    s.push("Sound pacing is under-specified — use soundMusicInstruction for hits, ducking, silence-before-payoff, or music shifts at story turns.");
  }
  if (scores.emotionalFlow < 0.44) {
    s.push("Emotional through-line is thin — lean on observable action + dialogue in captions and clipPurpose.");
  }
  if (scores.viralPotentialScore < 0.48) {
    s.push("Viral-structure proxy is low — strengthen a single curiosity thread and one clear payoff beat across the timeline.");
  }
  if (scores.relatabilityScore < 0.45) {
    s.push("Add one concrete relatable beat (specific situation, social truth, or identity moment) in early captions.");
  }
  if (scores.emotionalImpactScore < 0.44) {
    s.push("Emotional impact reads flat — vary delivery cues in pacingInstruction and soundMusicInstruction (build → release).");
  }
  return s;
}

export async function evaluateRenderQuality(params: {
  outputPath: string;
  timeline: AiEditTimelinePlan;
  transcriptSegments?: TranscriptSegment[] | null;
  targetLengthSec: BriefLengthSec;
  editStylePreset: EditStylePresetId;
  ffmpegBin: string;
  videoAnalysis?: VideoAnalysis | null;
}): Promise<RenderQualityReport | null> {
  if (!isQualityScoringEnabled()) return null;

  const { outputPath, timeline, transcriptSegments, targetLengthSec, editStylePreset, ffmpegBin, videoAnalysis } =
    params;

  let outputDurationSec: number | null = null;
  try {
    let stderr = "";
    try {
      const r = await execFileAsync(ffmpegBin, ["-hide_banner", "-i", outputPath], {
        maxBuffer: 20 * 1024 * 1024,
        timeout: 120_000,
      });
      stderr = `${r.stderr ?? ""}${r.stdout ?? ""}`;
    } catch (e: unknown) {
      const err = e as { stderr?: string; stdout?: string };
      stderr = `${typeof err.stderr === "string" ? err.stderr : ""}${typeof err.stdout === "string" ? err.stdout : ""}`;
    }
    outputDurationSec = parseDurationFromProbe(stderr);
  } catch {
    outputDurationSec = null;
  }

  const scores = computeHeuristicQualityScores({
    timeline,
    transcriptSegments,
    targetLengthSec,
    outputDurationSec,
    psychology: videoAnalysis?.psychology ?? null,
  });

  const suggestions = buildSuggestions(scores, editStylePreset);
  const ok = scores.retentionQuality >= 0.42;

  return {
    ok,
    notes: scores.notes,
    scores,
    suggestions,
    outputDurationSec,
  };
}
