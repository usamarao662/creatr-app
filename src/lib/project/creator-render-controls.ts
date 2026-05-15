import type { RenderStyleFromPreset } from "@/lib/project/edit-style-presets";

export type CreatorRenderIntensityId = "subtle" | "balanced" | "aggressive";

/** Per-project render tuning (sessionStorage on `ProjectBrief`). */
export type CreatorRenderControls = {
  /** 70–130, 100 = match edit preset */
  captionSizePercent: number;
  /** 0 = lower on frame, 100 = higher */
  captionPositionPercent: number;
  /** 0–100 music bed loudness */
  musicVolumePercent: number;
  /** 0–100 dialogue / original mix level */
  dialogueVolumePercent: number;
  renderIntensity: CreatorRenderIntensityId;
  /** Transcript dead-time trim (talking head / fast social) */
  deadTimeRemoval: boolean;
  /** Keyword ASS emphasis when decision engine runs */
  advancedCaptions: boolean;
  /** Psychology-derived zoom / pause / caption hints when decision engine runs */
  viralPsychology: boolean;
};

export const DEFAULT_CREATOR_RENDER_CONTROLS: CreatorRenderControls = {
  captionSizePercent: 100,
  captionPositionPercent: 50,
  musicVolumePercent: 70,
  dialogueVolumePercent: 100,
  renderIntensity: "balanced",
  deadTimeRemoval: false,
  advancedCaptions: true,
  viralPsychology: true,
};

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function num(v: unknown, fallback: number): number {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : fallback;
}

function parseIntensity(v: unknown): CreatorRenderIntensityId {
  if (v === "subtle" || v === "balanced" || v === "aggressive") return v;
  return "balanced";
}

/** Parse client/API body into controls; unknown fields → defaults. */
export function coerceCreatorRenderControls(raw: unknown): CreatorRenderControls {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_CREATOR_RENDER_CONTROLS };
  const o = raw as Record<string, unknown>;
  return {
    captionSizePercent: clamp(Math.round(num(o.captionSizePercent, DEFAULT_CREATOR_RENDER_CONTROLS.captionSizePercent)), 70, 130),
    captionPositionPercent: clamp(
      Math.round(num(o.captionPositionPercent, DEFAULT_CREATOR_RENDER_CONTROLS.captionPositionPercent)),
      0,
      100,
    ),
    musicVolumePercent: clamp(Math.round(num(o.musicVolumePercent, DEFAULT_CREATOR_RENDER_CONTROLS.musicVolumePercent)), 0, 100),
    dialogueVolumePercent: clamp(
      Math.round(num(o.dialogueVolumePercent, DEFAULT_CREATOR_RENDER_CONTROLS.dialogueVolumePercent)),
      0,
      100,
    ),
    renderIntensity: parseIntensity(o.renderIntensity),
    deadTimeRemoval: typeof o.deadTimeRemoval === "boolean" ? o.deadTimeRemoval : DEFAULT_CREATOR_RENDER_CONTROLS.deadTimeRemoval,
    advancedCaptions:
      typeof o.advancedCaptions === "boolean" ? o.advancedCaptions : DEFAULT_CREATOR_RENDER_CONTROLS.advancedCaptions,
    viralPsychology: typeof o.viralPsychology === "boolean" ? o.viralPsychology : DEFAULT_CREATOR_RENDER_CONTROLS.viralPsychology,
  };
}

export function mergeCreatorRenderControls(
  base: CreatorRenderControls,
  partial: Partial<CreatorRenderControls> | null | undefined,
): CreatorRenderControls {
  if (!partial || typeof partial !== "object") return base;
  return coerceCreatorRenderControls({ ...base, ...partial });
}

/** Fade / decision-zoom multipliers from intensity (conservative). */
export function creatorIntensityMultipliers(intensity: CreatorRenderIntensityId): { fade: number; decisionZoom: number } {
  switch (intensity) {
    case "subtle":
      return { fade: 1.1, decisionZoom: 0.994 };
    case "aggressive":
      return { fade: 0.9, decisionZoom: 1.012 };
    default:
      return { fade: 1, decisionZoom: 1 };
  }
}

export function renderStyleWithCreator(base: RenderStyleFromPreset, c: CreatorRenderControls): RenderStyleFromPreset {
  const sizeMul = c.captionSizePercent / 100;
  const fs = Math.round(clamp(base.captionFontSize * sizeMul, 16, 48));
  const posT = (c.captionPositionPercent - 50) / 50;
  const mv = Math.round(clamp(base.captionMarginV - posT * 52, 96, 320));
  return {
    ...base,
    captionFontSize: fs,
    captionMarginV: mv,
  };
}
