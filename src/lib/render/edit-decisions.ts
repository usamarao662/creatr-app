/**
 * Converts transcript + timeline + preset (+ optional director plan) into
 * conservative visual instructions. Used only when CREATR_RENDER_DECISION_ENGINE=1.
 *
 * Future: freeze frames, speed ramps, stock b-roll insertion — extend types here.
 */

import type { AiDirectorPlan, AiEditTimelinePlan, TranscriptSegment, VideoAnalysis } from "@/lib/project/brief";
import type { EditStylePresetId } from "@/lib/project/edit-style-presets";
import { buildPsychologyVisualInstructions } from "@/lib/psychology/psychology-edit-decisions";
import { inferViralPsychologySnapshot } from "@/lib/psychology/viral-intelligence";
import { isRetentionIntelligenceEnabled, isViralPsychologyLayerEnabled } from "@/lib/render/render-feature-flags";
import { buildRetentionStoryDecisions, segmentEnergyScore } from "@/lib/render/retention-story-intelligence";
import type { CaptionEmphasisAnimation, VisualEditInstruction } from "@/lib/render/visual-edit-instructions";

export type { CaptionEmphasisAnimation, VisualEditInstruction } from "@/lib/render/visual-edit-instructions";

/** Per-render overrides for optional layers (undefined = follow env flag). */
export type EditDecisionLayerToggles = {
  retentionIntelligence?: boolean;
  viralPsychologyLayer?: boolean;
};

const STOP = new Set([
  "the",
  "and",
  "this",
  "that",
  "with",
  "your",
  "you",
  "are",
  "was",
  "for",
  "our",
  "we",
  "to",
  "a",
  "an",
  "of",
  "in",
  "on",
  "it",
  "is",
  "at",
  "as",
  "be",
  "but",
  "or",
  "so",
  "if",
  "just",
  "like",
  "really",
  "very",
]);

export type EditDecisionContext = {
  timeline: AiEditTimelinePlan;
  editStylePreset: EditStylePresetId;
  transcriptSegments?: TranscriptSegment[] | null;
  editingPrompt?: string | null;
  aiDirectorPlan?: AiDirectorPlan | null;
  /** Optional; enriches viral psychology instructions when `CREATR_VIRAL_PSYCHOLOGY_LAYER` is on. */
  videoAnalysis?: VideoAnalysis | null;
};

const PLACE_LIKE = /\b(cafe|restaurant|airport|beach|city|studio|office|home|kitchen|street|park|hotel|downtown)\b/i;
const OBJECT_LIKE = /\b(phone|camera|laptop|car|bike|coffee|book|bag|watch|drone)\b/i;

/** Longest “content” word for caption emphasis (MVP heuristic). */
export function pickEmphasisWord(caption: string): string | null {
  const words = caption
    .replace(/[^\w\s'-]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 5 && !STOP.has(w.toLowerCase()));
  if (!words.length) return null;
  words.sort((a, b) => b.length - a.length);
  return words[0] ?? null;
}

function transcriptBlob(segments: TranscriptSegment[] | null | undefined): string {
  if (!segments?.length) return "";
  return segments.map((s) => s.text).join(" ");
}

/**
 * Builds a small ordered list of instructions. Render consumes zoom + caption types;
 * b_roll_suggestion entries are forward-compatible metadata.
 * @param layers Optional per-render toggles; each `undefined` means use the env flag.
 */
export function buildEditDecisions(ctx: EditDecisionContext, layers?: EditDecisionLayerToggles | null): VisualEditInstruction[] {
  const { timeline, editStylePreset, transcriptSegments, aiDirectorPlan, videoAnalysis, editingPrompt } = ctx;
  const n = timeline.segments.length;
  if (n === 0) return [];

  const out: VisualEditInstruction[] = [];
  const tb = transcriptBlob(transcriptSegments ?? undefined);

  // Rhythm-led pulses: fewer, smaller zooms — only where segment energy supports a reset
  if (editStylePreset === "fast_social_reel" || editStylePreset === "comedy_skit") {
    for (let i = 1; i < n; i++) {
      if (i % 4 !== 0) continue;
      const e = segmentEnergyScore(timeline.segments[i]);
      if (e >= 0.5 || i <= 2) {
        out.push({ type: "zoom_in", segmentIndex: i, strength: 1.03, reason: "rhythm_pulse" });
      }
    }
  } else if (editStylePreset === "travel_vlog" || editStylePreset === "product") {
    for (let i = 2; i < n; i += 5) {
      const e = segmentEnergyScore(timeline.segments[i]);
      if (e >= 0.46 || i % 9 === 2) {
        out.push({ type: "zoom_in", segmentIndex: i, strength: 1.026, reason: "movement_beat" });
      }
    }
  }

  // Emphasis zoom from timeline / director cues
  for (let i = 0; i < n; i++) {
    const seg = timeline.segments[i];
    const blob = `${seg.clipPurpose} ${seg.pacingInstruction} ${seg.suggestedCutType} ${seg.captionText}`.toLowerCase();
    if (/zoom|emphas|keyword|punch|beat|important|remember|key point|reveal|tension|payoff/.test(blob)) {
      out.push({ type: "zoom_in", segmentIndex: i, strength: 1.045, reason: "timeline_emphasis" });
    }
  }

  // Storytelling / hook language from director plan (light nudge on first segment)
  const story =
    aiDirectorPlan?.storytellingSuggestedHook?.trim() ||
    aiDirectorPlan?.storytellingZoomMoment?.trim() ||
    "";
  if (story && story !== "—" && /hook|zoom|punch|reveal|secret|finally/.test(story.toLowerCase())) {
    out.push({ type: "zoom_in", segmentIndex: 0, strength: 1.035, reason: "storytelling_hook" });
  }

  // Caption keyword emphasis targets
  for (let i = 0; i < n; i++) {
    const cap = timeline.segments[i]?.captionText?.trim();
    if (!cap || cap === "—") continue;
    const w = pickEmphasisWord(cap);
    if (w) {
      const animation: CaptionEmphasisAnimation =
        editStylePreset === "comedy_skit" || editStylePreset === "fast_social_reel" || editStylePreset === "talking_head"
          ? "pop"
          : editStylePreset === "cinematic" || editStylePreset === "luxury"
            ? "fade"
            : "none";
      out.push({ type: "caption_emphasis", segmentIndex: i, word: w, animation });
    }
  }

  // B-roll hints from transcript (structure only — no media inserted)
  if (PLACE_LIKE.test(tb)) {
    const m = tb.match(PLACE_LIKE);
    if (m?.[0]) out.push({ type: "b_roll_suggestion", phrase: m[0], reason: "transcript_place" });
  }
  if (OBJECT_LIKE.test(tb)) {
    const m = tb.match(OBJECT_LIKE);
    if (m?.[0]) out.push({ type: "b_roll_suggestion", phrase: m[0], reason: "transcript_object" });
  }

  // Dedupe zoom_in per segment (keep strongest strength) before merging retention layer
  const zoomBySeg = new Map<number, { strength: number; reason: string }>();
  for (const ins of out) {
    if (ins.type !== "zoom_in") continue;
    const prev = zoomBySeg.get(ins.segmentIndex);
    const capS = Math.min(1.1, ins.strength);
    if (!prev || capS > prev.strength) {
      zoomBySeg.set(ins.segmentIndex, { strength: capS, reason: ins.reason });
    }
  }
  const zooms: VisualEditInstruction[] = [...zoomBySeg.entries()].map(([segmentIndex, v]) => ({
    type: "zoom_in" as const,
    segmentIndex,
    strength: v.strength,
    reason: v.reason,
  }));

  let merged: VisualEditInstruction[] = [...zooms, ...out.filter((x) => x.type !== "zoom_in")];

  const useRetention = layers?.retentionIntelligence ?? isRetentionIntelligenceEnabled();
  if (useRetention) {
    merged = [...merged, ...buildRetentionStoryDecisions({ timeline, editStylePreset, transcriptSegments, aiDirectorPlan })];
    merged = dedupeDecisions(merged, n);
  }

  const usePsych = layers?.viralPsychologyLayer ?? isViralPsychologyLayerEnabled();
  if (usePsych) {
    const psychologySnapshot =
      videoAnalysis?.psychology ??
      inferViralPsychologySnapshot({
        editingPrompt: editingPrompt?.trim() ?? "",
        transcript: null,
        transcriptSegments: transcriptSegments ?? null,
        videoContentType: videoAnalysis?.contentType ?? null,
        analysisExplanation: videoAnalysis?.explanation ?? null,
        visualNotes: videoAnalysis?.visualNotes ?? null,
        audioTranscriptNotes: videoAnalysis?.audioTranscriptNotes ?? null,
      });
    merged = [...merged, ...buildPsychologyVisualInstructions(timeline, psychologySnapshot)];
    merged = dedupeDecisions(merged, n);
  }

  return merged;
}

/** Merge duplicate zoom (max strength) and caption (retention overrides base when same segment). */
function dedupeDecisions(list: VisualEditInstruction[], segmentCount: number): VisualEditInstruction[] {
  const zoomBySeg = new Map<number, { strength: number; reason: string }>();
  const captions = new Map<number, Extract<VisualEditInstruction, { type: "caption_emphasis" }>>();
  const rest: VisualEditInstruction[] = [];

  for (const ins of list) {
    if (ins.type === "zoom_in") {
      const prev = zoomBySeg.get(ins.segmentIndex);
      const s = Math.min(1.12, ins.strength);
      if (!prev || s > prev.strength) zoomBySeg.set(ins.segmentIndex, { strength: s, reason: ins.reason });
      continue;
    }
    if (ins.type === "caption_emphasis") {
      if (ins.segmentIndex >= 0 && ins.segmentIndex < segmentCount) {
        captions.set(ins.segmentIndex, ins);
      }
      continue;
    }
    rest.push(ins);
  }

  const zooms: VisualEditInstruction[] = [...zoomBySeg.entries()].map(([segmentIndex, v]) => ({
    type: "zoom_in" as const,
    segmentIndex,
    strength: v.strength,
    reason: v.reason,
  }));
  return [...zooms, ...captions.values(), ...rest];
}

export function zoomMultiplierForSegment(
  segmentIndex: number,
  decisions: VisualEditInstruction[],
): number {
  let m = 1;
  for (const d of decisions) {
    if (d.type === "zoom_in" && d.segmentIndex === segmentIndex) {
      m = Math.max(m, d.strength);
    }
  }
  return Math.min(1.12, m);
}

export function emphasisWordsFromDecisions(
  segmentCount: number,
  decisions: VisualEditInstruction[],
): (string | null)[] {
  const arr: (string | null)[] = Array.from({ length: segmentCount }, () => null);
  for (const d of decisions) {
    if (d.type === "caption_emphasis" && d.segmentIndex >= 0 && d.segmentIndex < segmentCount) {
      const w = d.word.trim();
      if (w) arr[d.segmentIndex] = w;
    }
  }
  return arr;
}

/** Per-segment caption emphasis motion from decisions (advanced captions). */
export function emphasisAnimationsFromDecisions(
  segmentCount: number,
  decisions: VisualEditInstruction[],
): (CaptionEmphasisAnimation | undefined)[] {
  const arr: (CaptionEmphasisAnimation | undefined)[] = Array.from({ length: segmentCount }, () => undefined);
  for (const d of decisions) {
    if (d.type === "caption_emphasis" && d.segmentIndex >= 0 && d.segmentIndex < segmentCount) {
      arr[d.segmentIndex] = d.animation ?? "none";
    }
  }
  return arr;
}
