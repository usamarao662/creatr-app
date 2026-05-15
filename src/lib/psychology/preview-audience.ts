/**
 * Client-safe audience scores for preview UI (no server-only deps).
 */

import type { AiDirectorPlan, VideoAnalysis } from "@/lib/project/brief";
import type { ViralPsychologySnapshot } from "@/lib/psychology/viral-intelligence";

export type PreviewAudienceScores = {
  curiosity: number;
  emotion: number;
  relatability: number;
  tension: number;
  shareability: number;
  hookStrength: number;
  viralPotential: number;
};

function pct01(x: number): number {
  return Math.round(Math.min(1, Math.max(0, x)) * 100);
}

/** 0–100 for progress bars */
export function previewAudienceScoresFromPsychology(p: ViralPsychologySnapshot): PreviewAudienceScores {
  const t = p.triggerScores;
  const hook01 = Math.min(
    1,
    0.28 +
      t.curiosity * 0.22 +
      t.surprise * 0.14 +
      t.tension * 0.12 +
      (p.bestHookCandidate.length > 24 ? 0.14 : 0.06) +
      (/\?/.test(p.bestHookCandidate) ? 0.12 : 0),
  );
  return {
    curiosity: pct01(t.curiosity),
    emotion: pct01(t.emotion),
    relatability: pct01(t.relatability),
    tension: pct01(t.tension),
    shareability: pct01(p.shareabilityScore),
    hookStrength: pct01(hook01),
    viralPotential: pct01(p.viralPotentialScore),
  };
}

function pushUnique(out: string[], line: string, max: number) {
  const s = line.replace(/\s+/g, " ").trim();
  if (s.length < 6 || s === "—") return;
  if (out.some((x) => x.toLowerCase() === s.toLowerCase())) return;
  out.push(s);
  if (out.length >= max) return;
}

/** 3–5 hook lines for user selection (psychology + director; no raw model dumps). */
export function collectHookOptionLines(params: {
  videoAnalysis?: VideoAnalysis | null;
  aiDirectorPlan?: AiDirectorPlan | null;
}): string[] {
  const out: string[] = [];
  const max = 5;
  const psych = params.videoAnalysis?.psychology;
  if (psych) {
    pushUnique(out, psych.bestHookCandidate, max);
    for (const h of psych.alternateHooks ?? []) pushUnique(out, h, max);
    pushUnique(out, psych.strongestCuriosityHook, max);
    pushUnique(out, psych.strongestCaptionOpening, max);
  }
  const plan = params.aiDirectorPlan;
  if (plan) {
    const hookFirst = plan.hookFirstSeconds?.trim() ?? "";
    if (hookFirst) {
      const firstLine = hookFirst.split(/\n+/)[0]?.trim() ?? hookFirst;
      pushUnique(out, firstLine.slice(0, 200), max);
    }
    const storyHook = plan.storytellingSuggestedHook?.trim();
    if (storyHook && storyHook !== "—") pushUnique(out, storyHook.slice(0, 200), max);
  }
  return out.slice(0, max);
}
