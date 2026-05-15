/**
 * Parse `videoAnalysis` JSON from client / sessionStorage (server routes + UI).
 */

import type { VideoAnalysis, VideoContentType } from "@/lib/project/brief";
import { VIDEO_CONTENT_TYPE_IDS } from "@/lib/project/brief";

export function parseVideoAnalysis(raw: unknown): VideoAnalysis | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const ct = typeof o.contentType === "string" ? o.contentType.trim() : "";
  if (!(VIDEO_CONTENT_TYPE_IDS as readonly string[]).includes(ct)) return null;
  let confidence = typeof o.confidence === "number" ? o.confidence : Number(o.confidence);
  if (!Number.isFinite(confidence)) return null;
  confidence = Math.min(1, Math.max(0, confidence));
  const str = (k: keyof VideoAnalysis) => {
    const v = o[k as string];
    return typeof v === "string" ? v.trim() : "";
  };
  const explanation = str("explanation");
  const visualNotes = str("visualNotes");
  const audioTranscriptNotes = str("audioTranscriptNotes");
  const recommendedEditStyle = str("recommendedEditStyle");
  if (!explanation || !visualNotes || !audioTranscriptNotes || !recommendedEditStyle) return null;

  return {
    contentType: ct as VideoContentType,
    confidence,
    explanation,
    visualNotes,
    audioTranscriptNotes,
    recommendedEditStyle,
  };
}
