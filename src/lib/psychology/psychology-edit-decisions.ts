/**
 * Maps psychology snapshot → forward-compatible visual instructions (render may no-op some).
 */

import type { AiEditTimelinePlan } from "@/lib/project/brief";
import type { ViralPsychologySnapshot } from "@/lib/psychology/viral-intelligence";
import type { VisualEditInstruction } from "@/lib/render/visual-edit-instructions";

const STOP = new Set(["the", "and", "this", "that", "with", "your", "you", "are", "for", "our", "we", "to", "a", "an", "of", "in", "on", "it", "is", "at", "as", "be", "but", "or", "so", "if", "just", "like", "really", "very"]);

function pickHighlightWord(caption: string): string | null {
  const words = caption
    .replace(/[^\w\s'-]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 5 && !STOP.has(w.toLowerCase()));
  if (!words.length) return null;
  words.sort((a, b) => b.length - a.length);
  return words[0] ?? null;
}

function findSegmentIndexForText(timeline: AiEditTimelinePlan, needle: string): number {
  const n = needle.trim().slice(0, 24).toLowerCase();
  if (n.length < 4) return -1;
  for (let i = 0; i < timeline.segments.length; i++) {
    const cap = timeline.segments[i]?.captionText?.toLowerCase() ?? "";
    if (cap.includes(n)) return i;
  }
  return -1;
}

/** Sparse, intentional instructions — never replaces base decision engine output. */
export function buildPsychologyVisualInstructions(
  timeline: AiEditTimelinePlan,
  psychology: ViralPsychologySnapshot,
): VisualEditInstruction[] {
  const out: VisualEditInstruction[] = [];
  const n = timeline.segments.length;
  if (n === 0) return out;

  const relIdx = findSegmentIndexForText(timeline, psychology.strongestRelatableLine);
  if (relIdx >= 0) {
    const w = pickHighlightWord(psychology.strongestRelatableLine) ?? pickHighlightWord(timeline.segments[relIdx]?.captionText ?? "");
    if (w) {
      out.push({
        type: "caption_emphasis",
        segmentIndex: relIdx,
        word: w,
        animation: "slow_fade",
        reason: "relatability_peak",
      });
    }
  }

  const shareIdx = Math.min(n - 1, Math.max(0, Math.floor(psychology.shareableBeatOutputRatio * n)));
  if (psychology.shareabilityScore > 0.52 && shareIdx >= 0) {
    out.push({
      type: "zoom_in",
      segmentIndex: shareIdx,
      strength: 1.034,
      reason: "shareability_beat",
    });
  }

  if (psychology.triggerScores.tension > 0.48 && n > 2) {
    const revealIdx = Math.min(n - 1, Math.max(1, Math.floor(n * 0.55)));
    out.push({
      type: "pause_before_reveal",
      segmentIndex: revealIdx - 1,
      durationHintSec: 0.55,
      reason: "curiosity_tension",
    });
  }

  if (psychology.triggerScores.identity > 0.5) {
    const idx = Math.min(2, n - 1);
    out.push({
      type: "zoom_in",
      segmentIndex: idx,
      strength: 1.028,
      reason: "identity_trigger",
    });
  }

  return out;
}
