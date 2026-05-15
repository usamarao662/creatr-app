/**
 * Shared instruction types for the render decision path (decision engine + retention layer).
 */

export type CaptionEmphasisAnimation = "pop" | "fade" | "slow_fade" | "none";

export type VisualEditInstruction =
  | { type: "zoom_in"; segmentIndex: number; strength: number; reason: string }
  | {
      type: "caption_emphasis";
      segmentIndex: number;
      word: string;
      /** ASS styling hint; optional. */
      animation?: CaptionEmphasisAnimation;
      /** e.g. relatability_peak — forward-compatible metadata. */
      reason?: string;
    }
  | { type: "b_roll_suggestion"; phrase: string; reason: string }
  /** Forward-compatible: aligned to segment boundaries until a dedicated audio pass exists. */
  | {
      type: "audio_hit";
      afterSegmentIndex: number;
      suggestedSfxId?: string;
      reason: string;
    }
  /** Render treats as planning metadata today (no extra FFmpeg pause layer yet). */
  | {
      type: "pause_before_reveal";
      segmentIndex: number;
      durationHintSec: number;
      reason: string;
    };
