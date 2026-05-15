/**
 * Future-ready layer for aggregated pacing patterns from high-performing short-form edits.
 * Stores derived metrics only — never copies creator-specific content or proprietary reels.
 */

export const VIRAL_REEL_PATTERN_VERSION = 1 as const;

export type ViralReelPatternSource = "stub" | "aggregated_metrics";

/** Normalized profile usable to bias cut density / hook windows in a future pipeline step. */
export type ViralReelPatternProfile = {
  version: typeof VIRAL_REEL_PATTERN_VERSION;
  source: ViralReelPatternSource;
  /** Optional: cuts per minute of finished runtime (0–120 typical). */
  cutDensityPerMin?: number;
  /** Optional: median on-screen caption window in seconds. */
  medianCaptionHoldSec?: number;
  /** Optional: seconds from start to first hard turn / hook escalation. */
  hookEscalationSec?: number;
};

export function emptyViralReelPatternProfile(): ViralReelPatternProfile {
  return { version: VIRAL_REEL_PATTERN_VERSION, source: "stub" };
}

/**
 * Reserved merge for future ingestion jobs. Today returns `base` unchanged.
 * When implemented: recompute weighted medians from anonymized histograms only.
 */
export function mergeViralReelPatternProfiles(
  base: ViralReelPatternProfile,
  incoming: ViralReelPatternProfile,
): ViralReelPatternProfile {
  void incoming;
  return base;
}
