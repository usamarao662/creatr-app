/**
 * Server-only feature flags for the cinematic / retention render path.
 * All default OFF — unset env → identical behavior to the stable pipeline.
 */

function truthy(v: string | undefined): boolean {
  if (!v) return false;
  const t = v.trim().toLowerCase();
  return t === "1" || t === "true" || t === "yes" || t === "on";
}

/** AI-style edit decisions (zoom pulses, caption emphasis, b-roll hints). */
export function isRenderDecisionEngineEnabled(): boolean {
  return truthy(process.env.CREATR_RENDER_DECISION_ENGINE);
}

/** ASS caption emphasis (keyword highlight) — requires decision engine for word pick. */
export function isRenderAdvancedCaptionsEnabled(): boolean {
  return truthy(process.env.CREATR_RENDER_ADVANCED_CAPTIONS);
}

/** Slightly tighter crossfades when transcript + talking-head (micro pacing). */
export function isRenderRetentionFadeBiasEnabled(): boolean {
  return truthy(process.env.CREATR_RENDER_RETENTION_FADE_BIAS);
}

/** Reserved: post-render AI review (no-op until implemented). */
export function isPostRenderQualityCheckEnabled(): boolean {
  return truthy(process.env.CREATR_POST_RENDER_QA);
}

/** Heuristic quality scores + notes after render (transcript/timeline shape; no vision). */
export function isQualityScoringEnabled(): boolean {
  return truthy(process.env.CREATR_QUALITY_SCORING) || isPostRenderQualityCheckEnabled();
}

/**
 * Retention & storytelling intelligence layer (rhythm, pattern interrupts, hook bias,
 * audio_hit placeholders). Requires decision engine for meaningful effect downstream.
 */
export function isRetentionIntelligenceEnabled(): boolean {
  return truthy(process.env.CREATR_RETENTION_INTELLIGENCE);
}

/** Human psychology & viral heuristics for edit decisions (keyword inference; gated by env). */
export function isViralPsychologyLayerEnabled(): boolean {
  return truthy(process.env.CREATR_VIRAL_PSYCHOLOGY_LAYER);
}

/**
 * Transcript-based dead-time tightening for talking head + fast social reel (v1).
 * Default off — unset env → same trim behavior as before (talking-head-only path unchanged unless this is on).
 */
export function isDeadTimeRemovalV1Enabled(): boolean {
  return truthy(process.env.CREATR_DEAD_TIME_V1);
}
