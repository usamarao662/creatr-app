/**
 * Retention & storytelling heuristics — converts editing-theory ideas into measurable
 * signals (rhythm, pattern interrupts, hook bias, curiosity) without embedding any
 * copyrighted source text. All outputs are conservative; render applies with fallbacks.
 */

import type { AiDirectorPlan, AiEditTimelinePlan, TranscriptSegment } from "@/lib/project/brief";
import type { EditStylePresetId } from "@/lib/project/edit-style-presets";

import type { ViralPsychologySnapshot } from "@/lib/psychology/viral-intelligence";

import type { VisualEditInstruction } from "@/lib/render/visual-edit-instructions";

/** Preset-tuned retention behavior (intervals in “segment index” space, not seconds). */
export type RetentionPresetProfile = {
  /** Rough seconds between pattern-interrupt beats if mapped 1:1 to ~2s output segments */
  patternEverySegments: number;
  maxZoomPulse: number;
  hookZoomBoost: number;
  /** Prefer “pop” style caption emphasis when true */
  captionPopBias: boolean;
  /** Narrative cues that suggest a curiosity / open-loop beat */
  curiosityRegex: RegExp;
  /** Skip low-energy pattern-interrupt zooms unless curiosity / “?” cue */
  minEnergyPatternInterrupt: number;
};

export function retentionProfileForPreset(preset: EditStylePresetId): RetentionPresetProfile {
  switch (preset) {
    case "talking_head":
      return {
        patternEverySegments: 3,
        maxZoomPulse: 1.038,
        hookZoomBoost: 1.038,
        captionPopBias: true,
        curiosityRegex: /\b(why|how|what if|secret|nobody|never|finally|truth|wrong)\b/i,
        minEnergyPatternInterrupt: 0.44,
      };
    case "comedy_skit":
      return {
        patternEverySegments: 3,
        maxZoomPulse: 1.048,
        hookZoomBoost: 1.048,
        captionPopBias: true,
        curiosityRegex: /\b(wait|plot twist|joke|punch|but then|actually)\b/i,
        minEnergyPatternInterrupt: 0.42,
      };
    case "fast_social_reel":
      return {
        patternEverySegments: 3,
        maxZoomPulse: 1.045,
        hookZoomBoost: 1.042,
        captionPopBias: true,
        curiosityRegex: /\b(watch|wait|you won|this is|insane|lost it)\b/i,
        minEnergyPatternInterrupt: 0.4,
      };
    case "cinematic":
    case "luxury":
      return {
        patternEverySegments: 6,
        maxZoomPulse: 1.022,
        hookZoomBoost: 1.018,
        captionPopBias: false,
        curiosityRegex: /\b(but|until|moment|silence|remember)\b/i,
        minEnergyPatternInterrupt: 0.48,
      };
    case "documentary":
      return {
        patternEverySegments: 5,
        maxZoomPulse: 1.026,
        hookZoomBoost: 1.022,
        captionPopBias: false,
        curiosityRegex: /\b(evidence|what happened|turns out|reveals)\b/i,
        minEnergyPatternInterrupt: 0.46,
      };
    case "travel_vlog":
      return {
        patternEverySegments: 4,
        maxZoomPulse: 1.032,
        hookZoomBoost: 1.032,
        captionPopBias: false,
        curiosityRegex: /\b(we made it|first time|you have to|hidden|local)\b/i,
        minEnergyPatternInterrupt: 0.43,
      };
    case "product":
      return {
        patternEverySegments: 4,
        maxZoomPulse: 1.03,
        hookZoomBoost: 1.026,
        captionPopBias: true,
        curiosityRegex: /\b(problem|fix|upgrade|worth it|results)\b/i,
        minEnergyPatternInterrupt: 0.43,
      };
    default:
      return {
        patternEverySegments: 4,
        maxZoomPulse: 1.03,
        hookZoomBoost: 1.026,
        captionPopBias: false,
        curiosityRegex: /\b(why|how|secret|finally)\b/i,
        minEnergyPatternInterrupt: 0.44,
      };
  }
}

/** 0–1 energy proxy from caption + purpose text (not raw “emotion” classification). */
export function segmentEnergyScore(seg: AiEditTimelinePlan["segments"][0]): number {
  const blob = `${seg.clipPurpose} ${seg.captionText} ${seg.pacingInstruction}`.toLowerCase();
  let score = 0.35;
  if (/\!|\?{2,}|…/.test(seg.captionText ?? "")) score += 0.12;
  if (/\b(wow|insane|crazy|love|hate|never|always|must|need)\b/.test(blob)) score += 0.18;
  if (/\b(stop|wait|look|listen|here|now)\b/.test(blob)) score += 0.1;
  if ((seg.captionText?.length ?? 0) > 42) score += 0.08;
  return Math.min(1, score);
}

/** Per-segment rhythm score (0–1) — longer captions + energetic words → higher. */
export function rhythmScoresForTimeline(timeline: AiEditTimelinePlan): number[] {
  return timeline.segments.map(segmentEnergyScore);
}

export function patternInterruptIndices(
  segmentCount: number,
  profile: RetentionPresetProfile,
): Set<number> {
  const set = new Set<number>();
  const step = Math.max(2, profile.patternEverySegments);
  for (let i = 1; i < segmentCount; i += step) {
    set.add(i);
  }
  return set;
}

/** Hook-first bias: nudge open when first line reads like tension or curiosity. */
export function hookEngineeringZoom(
  timeline: AiEditTimelinePlan,
  transcriptSegments: TranscriptSegment[] | undefined,
  profile: RetentionPresetProfile,
): number {
  const firstCap = timeline.segments[0]?.captionText?.trim() ?? "";
  const firstTx = transcriptSegments?.[0]?.text?.trim() ?? "";
  const blob = `${firstCap} ${firstTx}`.toLowerCase();
  let boost = 1;
  if (profile.curiosityRegex.test(blob)) boost *= 1.012;
  if (/\?/.test(blob)) boost *= 1.008;
  if (/^(so|look|okay|wait|here)/i.test(blob.trim())) boost *= 1.01;
  return Math.min(profile.hookZoomBoost, boost * 1.02);
}

/**
 * Extra instructions layered on top of the base decision engine.
 * Keeps strengths within safe zoom caps; render still dedupes zoom per segment.
 */
export function buildRetentionStoryDecisions(
  ctx: {
    timeline: AiEditTimelinePlan;
    editStylePreset: EditStylePresetId;
    transcriptSegments?: TranscriptSegment[] | null;
    aiDirectorPlan?: AiDirectorPlan | null;
  },
): VisualEditInstruction[] {
  const { timeline, editStylePreset, transcriptSegments, aiDirectorPlan } = ctx;
  const n = timeline.segments.length;
  if (n === 0) return [];

  const profile = retentionProfileForPreset(editStylePreset);
  const rhythm = rhythmScoresForTimeline(timeline);
  const interrupts = patternInterruptIndices(n, profile);
  const out: VisualEditInstruction[] = [];

  const hookZ = hookEngineeringZoom(timeline, transcriptSegments ?? undefined, profile);
  if (hookZ > 1.002) {
    out.push({
      type: "zoom_in",
      segmentIndex: 0,
      strength: Math.min(profile.maxZoomPulse + 0.02, hookZ),
      reason: "hook_engineering",
    });
  }

  for (let i = 0; i < n; i++) {
    if (!interrupts.has(i)) continue;
    const energy = rhythm[i] ?? 0.5;
    const seg = timeline.segments[i];
    const purpose = (seg?.clipPurpose ?? "").toLowerCase();
    const cap = seg?.captionText ?? "";
    if (energy < profile.minEnergyPatternInterrupt) {
      const curiosityCue =
        /\?/.test(cap) || profile.curiosityRegex.test(cap) || profile.curiosityRegex.test(purpose);
      if (!curiosityCue) continue;
    }
    const strength = 1.018 + Math.min(0.04, energy * 0.05);
    out.push({
      type: "zoom_in",
      segmentIndex: i,
      strength: Math.min(profile.maxZoomPulse, strength),
      reason: "pattern_interrupt",
    });
  }

  // Curiosity / open-loop beats from transcript + director storytelling fields
  const storyBlob = [
    aiDirectorPlan?.storytellingThought,
    aiDirectorPlan?.storytellingSuggestedHook,
    aiDirectorPlan?.storytellingDialogue,
    transcriptSegments?.map((s) => s.text).join(" "),
  ]
    .filter(Boolean)
    .join(" ");
  if (profile.curiosityRegex.test(storyBlob)) {
    const mid = Math.max(1, Math.floor(n * 0.35));
    out.push({
      type: "zoom_in",
      segmentIndex: Math.min(mid, n - 1),
      strength: Math.min(profile.maxZoomPulse, 1.032),
      reason: "curiosity_loop",
    });
  }

  // Comedy: slight extra zoom before segments whose caption hints a punchline (sound-driven pacing cue later)
  if (editStylePreset === "comedy_skit") {
    for (let i = 0; i < n; i++) {
      const cap = timeline.segments[i]?.captionText?.toLowerCase() ?? "";
      if (/\b(punch|killed|dead|nope|yep|boom)\b/.test(cap)) {
        out.push({
          type: "zoom_in",
          segmentIndex: i,
          strength: Math.min(profile.maxZoomPulse, 1.034),
          reason: "punchline_beat",
        });
      }
    }
  }

  // Audio-hit placeholders: sparse, high-energy only (sound-led; avoid SFX spam)
  let audioHits = 0;
  const maxAudioHits = 4;
  for (let i = 1; i < n && audioHits < maxAudioHits; i++) {
    if ((rhythm[i] ?? 0) > 0.78 && interrupts.has(i)) {
      out.push({
        type: "audio_hit",
        afterSegmentIndex: i - 1,
        suggestedSfxId: "whoosh",
        reason: "rhythm_peak",
      });
      audioHits += 1;
    }
  }

  return out;
}

export type HeuristicQualityScores = {
  hookStrength: number;
  /** Variance of per-segment energy proxy (caption + purpose). */
  pacingVariance: number;
  deadTimeRatio: number;
  curiositySignal: number;
  captionDensity: number;
  /** Average emotional-energy proxy across segments (0–1). */
  emotionalFlow: number;
  /** How well output segment lengths suggest varied rhythm (not flat, not chaotic). */
  pacingQuality: number;
  /** Open loops / questions across beats (0–1). */
  curiosityFlow: number;
  /** Proxy: soundMusicInstruction mentions hits, silence, ducking, etc. */
  soundPacingAlignment: number;
  /** Composite watchability from structure + sound + curiosity. */
  retentionQuality: number;
  /** Pattern-only: relatability / vulnerability signals. */
  relatabilityScore: number;
  /** Pattern-only: “would someone forward this?” proxy. */
  shareabilityScore: number;
  /** Pattern-only: structural viral potential from triggers + tension. */
  viralPotentialScore: number;
  /** Peak emotional-axis proxy (hope, humor, tension, etc.). */
  emotionalImpactScore: number;
  /** Same as retentionQuality (legacy aggregate field). */
  overall: number;
  notes: string[];
};

/** Lightweight scoring from transcript + timeline shape (no vision model). */
export function computeHeuristicQualityScores(params: {
  timeline: AiEditTimelinePlan;
  transcriptSegments?: TranscriptSegment[] | null;
  targetLengthSec: number;
  outputDurationSec: number | null;
  psychology?: ViralPsychologySnapshot | null;
}): HeuristicQualityScores {
  const { timeline, transcriptSegments, targetLengthSec, outputDurationSec, psychology: psych } = params;
  const notes: string[] = [];
  const segs = timeline.segments;
  const rhythm = rhythmScoresForTimeline(timeline);
  const meanR = rhythm.reduce((a, b) => a + b, 0) / Math.max(1, rhythm.length);
  const varR =
    rhythm.reduce((a, b) => a + (b - meanR) * (b - meanR), 0) / Math.max(1, rhythm.length);
  const pacingVariance = Math.min(1, Math.sqrt(varR) * 2.2);

  const gaps: number[] = [];
  if (transcriptSegments && transcriptSegments.length > 1) {
    const sorted = [...transcriptSegments].sort((a, b) => a.start - b.start);
    for (let i = 1; i < sorted.length; i++) {
      const g = sorted[i]!.start - sorted[i - 1]!.end;
      if (g > 0.05) gaps.push(g);
    }
  }
  const deadTimeRatio =
    gaps.length > 0 ? Math.min(1, gaps.reduce((a, b) => a + b, 0) / Math.max(1, targetLengthSec)) : 0.25;
  notes.push("Dead-time ratio uses transcript gaps only (no waveform).");

  const hookSeg = segs[0];
  const hookBlob = `${hookSeg?.captionText ?? ""} ${hookSeg?.clipPurpose ?? ""}`.toLowerCase();
  let hookStrength = 0.45;
  if (hookBlob.length > 20) hookStrength += 0.12;
  if (/\?|!/.test(hookBlob)) hookStrength += 0.15;
  if (/\b(secret|why|how|wait|stop|this)\b/.test(hookBlob)) hookStrength += 0.18;
  hookStrength = Math.min(1, hookStrength);

  const storyText = segs.map((s) => s.clipPurpose).join(" ");
  let curiositySignal = /\b(but|until|unless|if you|what if|why)\b/i.test(storyText) ? 0.62 : 0.4;
  curiositySignal = Math.min(1, curiositySignal + pacingVariance * 0.08);

  const captionDensity =
    segs.filter((s) => (s.captionText?.trim().length ?? 0) > 3).length / Math.max(1, segs.length);
  notes.push("Caption density = segments with non-trivial on-screen text.");

  const emotionalFlow = Math.min(1, meanR * 1.08);

  const outDurs = segs.map((s) => Math.max(0.05, s.endSec - s.startSec));
  const meanDur = outDurs.reduce((a, b) => a + b, 0) / Math.max(1, outDurs.length);
  const durVar =
    outDurs.reduce((a, d) => a + (d - meanDur) * (d - meanDur), 0) / Math.max(1, outDurs.length);
  const durCv = meanDur > 0.01 ? Math.sqrt(durVar) / meanDur : 0;
  const pacingQuality = Math.min(1, Math.max(0, 1 - Math.min(1, Math.abs(durCv - 0.42) * 3.2)));
  notes.push("Pacing quality rewards moderate variation in planned segment lengths.");

  const qMarks = segs.filter((s) => /\?/.test(s.captionText ?? "") || /\?/.test(s.clipPurpose)).length;
  const curiosityFlow = Math.min(1, curiositySignal + Math.min(0.22, (qMarks / Math.max(1, segs.length)) * 0.45));

  const soundHits = segs.filter((s) =>
    /\b(silence|hit|duck|bed|swell|whoosh|sting|drop|pause|build|release|punch|under\b)/i.test(
      s.soundMusicInstruction,
    ),
  ).length;
  const soundPacingAlignment = Math.min(1, soundHits / Math.max(3, Math.ceil(segs.length * 0.28)));
  notes.push("Sound pacing alignment is a keyword proxy on soundMusicInstruction (no waveform).");

  if (outputDurationSec != null && Math.abs(outputDurationSec - targetLengthSec) > 2.5) {
    notes.push("Output duration differs from target — check timeline mapping.");
  }

  const retentionQuality = Math.min(
    1,
    hookStrength * 0.22 +
      pacingQuality * 0.18 +
      pacingVariance * 0.12 +
      (1 - deadTimeRatio) * 0.14 +
      curiosityFlow * 0.14 +
      emotionalFlow * 0.1 +
      soundPacingAlignment * 0.1,
  );

  const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

  const relatabilityScore = psych
    ? clamp01(psych.triggerScores.relatability * 0.55 + psych.triggerScores.vulnerability * 0.45)
    : clamp01(0.32 + curiosityFlow * 0.28 + emotionalFlow * 0.4);

  const shareabilityScore = psych
    ? psych.shareabilityScore
    : clamp01(emotionalFlow * 0.45 + curiosityFlow * 0.38 + captionDensity * 0.17);

  const viralPotentialScore = psych ? psych.viralPotentialScore : clamp01(retentionQuality * 0.94 + hookStrength * 0.06);

  const emotionalImpactScore = psych
    ? clamp01(Math.max(...Object.values(psych.emotionScores)))
    : clamp01(emotionalFlow * 0.72 + pacingVariance * 0.28);

  if (psych) {
    notes.push("Psychology scores use heuristic trigger model (not clinical).");
  }

  return {
    hookStrength,
    pacingVariance,
    deadTimeRatio,
    curiositySignal,
    captionDensity,
    emotionalFlow,
    pacingQuality,
    curiosityFlow,
    soundPacingAlignment,
    retentionQuality,
    relatabilityScore,
    shareabilityScore,
    viralPotentialScore,
    emotionalImpactScore,
    overall: retentionQuality,
    notes,
  };
}
