/**
 * Heuristics for dead-time reduction while preserving intentional emotional pauses.
 * Used by the render trim pass (talking-head transcript tighten), not by OpenAI.
 */

import type { EditTimelineSegment } from "@/lib/project/brief";

/** When true, aggressive transcript edge-trim should soften for this segment. */
export function segmentSuggestsIntentionalPause(seg: EditTimelineSegment): boolean {
  const blob = `${seg.pacingInstruction} ${seg.clipPurpose} ${seg.suggestedCutType} ${seg.captionText}`.toLowerCase();
  if (
    /\b(punch|payoff|beat|hold|pause|silence|tension|reveal|let (it|that) land|wait for|after the|before the)\b/.test(blob)
  ) {
    return true;
  }
  if (/\b(comedic|dramatic)\s+pause\b/.test(blob)) return true;
  if (/…|\.{3}/.test(seg.captionText ?? "")) return true;
  return false;
}
