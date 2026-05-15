/**
 * Creatr Edit Style Presets — influence analysis, director plan, edit timeline, and render tuning.
 */

export type EditStylePresetId =
  | "cinematic"
  | "travel_vlog"
  | "documentary"
  | "comedy_skit"
  | "luxury"
  | "product"
  | "talking_head"
  | "fast_social_reel";

export type EditStylePresetDefinition = {
  id: EditStylePresetId;
  label: string;
  /** One line for picker UI */
  hint: string;
  pacingStyle: string;
  averageCutLength: string;
  captionStyle: string;
  transitionPreference: string;
  musicSoundDirection: string;
  colorMoodSuggestion: string;
  hookStyle: string;
  endingStyle: string;
  /** Burned-in subtitle tuning */
  renderCaptionFontSize: number;
  renderCaptionMarginV: number;
  renderCaptionOutline: number;
  renderCaptionShadow: number;
  /** Minimum trimmed segment length (seconds) */
  renderMinSegmentSec: number;
  /** Multiplier for crossfade durations (1 = default) */
  renderFadeDurationScale: number;
};

export const DEFAULT_EDIT_STYLE_PRESET: EditStylePresetId = "cinematic";

/** Edit presets where the 5-part storytelling framework (location → dialogue) drives director + timeline guidance. */
export const STORYTELLING_FRAMEWORK_EDIT_PRESETS: readonly EditStylePresetId[] = [
  "talking_head",
  "documentary",
  "travel_vlog",
  "comedy_skit",
] as const;

export function isStorytellingFrameworkEditPreset(preset: EditStylePresetId): boolean {
  return (STORYTELLING_FRAMEWORK_EDIT_PRESETS as readonly string[]).includes(preset);
}

export const EDIT_STYLE_PRESETS: Record<EditStylePresetId, EditStylePresetDefinition> = {
  cinematic: {
    id: "cinematic",
    label: "Cinematic",
    hint: "Slow breaths, emotional scale, filmic pacing",
    pacingStyle: "Measured and intentional; linger on atmosphere; build tension before payoffs.",
    averageCutLength: "2.5–5s average; hold hero shots longer; fewer but weightier cuts.",
    captionStyle: "Minimal lower-third lines; elegant sentence case; rare emoji; let visuals lead.",
    transitionPreference: "Soft dissolves, L-cuts, and gentle match cuts; avoid hyperactive whip unless motivated.",
    musicSoundDirection: "Cinematic beds, subtle risers, room tone; duck dialogue clearly; avoid busy EDM.",
    colorMoodSuggestion: "Rich contrast, teal–orange or natural film grade; soft highlights, deep shadows.",
    hookStyle: "Establish mood in 1s; wide or iconic frame + one strong line of voice or text.",
    endingStyle: "Resolve emotionally or loop a poetic beat; optional soft logo sting; avoid hard sell unless brief asks.",
    renderCaptionFontSize: 28,
    renderCaptionMarginV: 210,
    renderCaptionOutline: 3,
    renderCaptionShadow: 2,
    renderMinSegmentSec: 0.55,
    renderFadeDurationScale: 1.25,
  },
  travel_vlog: {
    id: "travel_vlog",
    label: "Travel Vlog",
    hint: "Energetic, handheld-friendly, destination-forward",
    pacingStyle: "Upbeat and curious; mix montage bursts with breathing moments at landmarks.",
    averageCutLength: "1–3s in montages; 3–6s when narrator lands a thought or joke.",
    captionStyle: "Friendly sentence case; light location tags; occasional emoji for vibe (plane, pin).",
    transitionPreference: "Whip/slide between similar motion; jump cuts for talking; match cuts on movement.",
    musicSoundDirection: "Bright indie or tropical house at moderate energy; keep ambience of location audible.",
    colorMoodSuggestion: "Warm daylight, lifted shadows, saturated skies; keep skin tones natural.",
    hookStyle: "Cold open on action or destination reveal; hook line in first 2s.",
    endingStyle: "Tease next location or CTA to follow; smile-to-camera sign-off works well.",
    renderCaptionFontSize: 30,
    renderCaptionMarginV: 190,
    renderCaptionOutline: 3,
    renderCaptionShadow: 2,
    renderMinSegmentSec: 0.35,
    renderFadeDurationScale: 1,
  },
  documentary: {
    id: "documentary",
    label: "Documentary",
    hint: "Truth-first, clear structure, respectful pacing",
    pacingStyle: "Clarity over flash; let interview beats play; use b-roll to illustrate facts.",
    averageCutLength: "3–7s on interviews; shorter inserts for evidence or contrast.",
    captionStyle: "Clean informational lower thirds; key names/dates on screen; no gimmicky fonts.",
    transitionPreference: "Straight cuts; invisible continuity; rare fade for time/location change.",
    musicSoundDirection: "Sparse underscore; avoid music under critical testimony unless very low.",
    colorMoodSuggestion: "Naturalistic color; controlled contrast; avoid heavy stylization unless archival.",
    hookStyle: "Provocative question or fact in first 2s; establish stakes without sensationalism.",
    endingStyle: "Call to reflect, donate, learn more, or next episode hook; honest tone.",
    renderCaptionFontSize: 26,
    renderCaptionMarginV: 200,
    renderCaptionOutline: 3,
    renderCaptionShadow: 1,
    renderMinSegmentSec: 0.65,
    renderFadeDurationScale: 0.85,
  },
  comedy_skit: {
    id: "comedy_skit",
    label: "Comedy / Skit",
    hint: "Timing, reaction beats, punchy captions",
    pacingStyle: "Rhythm of jokes; accelerate into punchlines; hold on reactions one beat longer than comfortable.",
    averageCutLength: "0.6–2s for gags; slightly longer for setup–payoff pairs.",
    captionStyle: "Bold key words; ALL CAPS for punchlines sparingly; emoji when it lands the joke.",
    transitionPreference: "Hard cuts and smash cuts; occasional whip for chaos; match on motion for misdirection.",
    musicSoundDirection: "Stings, record scratches, silly sfx; short music hits; silence for awkward comedy.",
    colorMoodSuggestion: "Bright, readable, slightly saturated; keep faces well-exposed.",
    hookStyle: "Mid-action or mid-joke in frame one; confuse-then-reveal in first 2s if possible.",
    endingStyle: "Tag or button; loop energy back to opening; CTA to follow for more skits.",
    renderCaptionFontSize: 32,
    renderCaptionMarginV: 175,
    renderCaptionOutline: 4,
    renderCaptionShadow: 2,
    renderMinSegmentSec: 0.22,
    renderFadeDurationScale: 0.75,
  },
  luxury: {
    id: "luxury",
    label: "Luxury",
    hint: "Restrained, premium, slow confidence",
    pacingStyle: "Slow, confident; emphasize texture and craft; almost no rushed cutting.",
    averageCutLength: "3–6s; hero product or environment holds even longer when lighting is beautiful.",
    captionStyle: "Small refined type; single words or short phrases; high negative space; no loud emoji.",
    transitionPreference: "Long dissolves or invisible cuts; parallax-feel via slow push (planning only).",
    musicSoundDirection: "Minimal piano/strings; wide dynamics; silence is luxury; subtle whooshes only.",
    colorMoodSuggestion: "Muted palette, creamy highlights, deep blacks; metallic sheen on product.",
    hookStyle: "Macro detail or logo reveal with hush; first line understated and premium.",
    endingStyle: "Brand lockup, whisper CTA, or invitation to discover; avoid loud sales tone.",
    renderCaptionFontSize: 24,
    renderCaptionMarginV: 220,
    renderCaptionOutline: 2,
    renderCaptionShadow: 2,
    renderMinSegmentSec: 0.7,
    renderFadeDurationScale: 1.35,
  },
  product: {
    id: "product",
    label: "Product",
    hint: "Feature-led, demo-first, clear captions",
    pacingStyle: "Problem → demo → proof → offer; tighten redundancies; repeat hero benefit.",
    averageCutLength: "1–3s for features; 0.5–1.5s for rapid benefit stacks in montage.",
    captionStyle: "Feature callouts, price anchors, checkmarks; short imperative lines; numbers big when spoken.",
    transitionPreference: "Clean cuts; match cuts on product orientation; pop transitions only for price drops.",
    musicSoundDirection: "Modern commercial bed; sidechain lightly under VO; UI clicks for UI demos.",
    colorMoodSuggestion: "Clean whites, punchy product color separation; consistent white balance.",
    hookStyle: "Pain point or bold claim in first 1s; show product by 2s if possible.",
    endingStyle: "Offer recap + urgency; QR or on-screen code; strong CTA line.",
    renderCaptionFontSize: 30,
    renderCaptionMarginV: 185,
    renderCaptionOutline: 3,
    renderCaptionShadow: 2,
    renderMinSegmentSec: 0.28,
    renderFadeDurationScale: 0.9,
  },
  talking_head: {
    id: "talking_head",
    label: "Talking Head",
    hint: "Face-forward explainers: speech-first cuts, dense captions, soft bed",
    pacingStyle:
      "Speech-first: cut on sentence and clause boundaries; remove long pauses and dead air; jump cuts between thoughts; hold slightly longer on definitions and numbers.",
    averageCutLength:
      "Roughly one thought per shot: ~0.8–3s for rapid setup, 2–5s when landing a key point; never random timing—follow transcript cadence.",
    captionStyle:
      "Subtitle-heavy: short lines (≤42 chars where possible), key terms in CAPS or **bold** intent in pacingInstruction; hook line on-screen in the first 1–3 seconds; minimal clutter.",
    transitionPreference:
      "Jump cut default between sentences; optional micro-fade only for topic shifts; reserve L/J-cut vocabulary for when b-roll is suggested.",
    musicSoundDirection:
      "Music off or barely audible bed (sidechain / duck under voice); prioritize clear dialogue; no competing melody under explanation.",
    colorMoodSuggestion:
      "Clean talking-head grade: natural skin, readable face, center-weighted framing (planning assumes simple center crop in post).",
    hookStyle:
      "First 1–3s: pattern interrupt + thesis or question as on-screen hook text; assume speaker is centered.",
    endingStyle:
      "Clear CTA (follow, subscribe, link, next step); recap one line; confident end hold.",
    renderCaptionFontSize: 34,
    renderCaptionMarginV: 178,
    renderCaptionOutline: 4,
    renderCaptionShadow: 2,
    renderMinSegmentSec: 0.28,
    renderFadeDurationScale: 0.55,
  },
  fast_social_reel: {
    id: "fast_social_reel",
    label: "Fast Social Reel",
    hint: "Retention-first, rapid hooks, TikTok-native energy",
    pacingStyle: "High tempo; pattern interrupts every few seconds; never linger without new information.",
    averageCutLength: "0.4–1.2s in stacks; occasional 2s breather on punchline or face.",
    captionStyle: "Big kinetic captions; word-by-word emphasis patterns; emoji when native to platform.",
    transitionPreference: "Whips, flashes, speed ramps (planning); hard cuts default; sound-led transitions.",
    musicSoundDirection: "Trend-forward energetic bed; tight sfx; hooks synced to downbeats when possible.",
    colorMoodSuggestion: "Punchy saturation and contrast; face pop; trendy LUT feel without breaking skintones.",
    hookStyle: "Pattern break in first frame; pattern interrupt by 1s; promise payoff clearly.",
    endingStyle: "Loop-friendly final line; strong CTA; tease comment debate or part 2.",
    renderCaptionFontSize: 34,
    renderCaptionMarginV: 165,
    renderCaptionOutline: 4,
    renderCaptionShadow: 2,
    renderMinSegmentSec: 0.16,
    renderFadeDurationScale: 0.65,
  },
};

export const EDIT_STYLE_PRESET_IDS = Object.keys(EDIT_STYLE_PRESETS) as EditStylePresetId[];

export const EDIT_STYLE_PRESET_OPTIONS: { id: EditStylePresetId; label: string; hint: string }[] = EDIT_STYLE_PRESET_IDS.map(
  (id) => ({
    id,
    label: EDIT_STYLE_PRESETS[id].label,
    hint: EDIT_STYLE_PRESETS[id].hint,
  }),
);

export function isEditStylePresetId(v: unknown): v is EditStylePresetId {
  return typeof v === "string" && v in EDIT_STYLE_PRESETS;
}

export function getEditStylePreset(id: EditStylePresetId): EditStylePresetDefinition {
  return EDIT_STYLE_PRESETS[id];
}

/** Block for OpenAI user/system context across analysis, director, and timeline. */
export function formatEditStylePresetForPrompt(id: EditStylePresetId): string {
  const p = getEditStylePreset(id);
  return `Edit Style Preset: ${p.label} (${p.id})
Pacing: ${p.pacingStyle}
Average cut length: ${p.averageCutLength}
Caption style: ${p.captionStyle}
Transition preference: ${p.transitionPreference}
Music / sound: ${p.musicSoundDirection}
Color / mood: ${p.colorMoodSuggestion}
Hook style: ${p.hookStyle}
Ending style: ${p.endingStyle}

Apply this preset together with the user’s explicit creative prompt and platform. If the prompt conflicts with the preset, follow the prompt for factual intent and use the preset for pacing, captions, and editorial tone.`;
}

export type RenderStyleFromPreset = {
  minSegmentSec: number;
  fadeDurationScale: number;
  captionFontSize: number;
  captionMarginV: number;
  captionOutline: number;
  captionShadow: number;
};

export function renderStyleOptionsFromPreset(id: EditStylePresetId): RenderStyleFromPreset {
  const p = getEditStylePreset(id);
  return {
    minSegmentSec: p.renderMinSegmentSec,
    fadeDurationScale: p.renderFadeDurationScale,
    captionFontSize: p.renderCaptionFontSize,
    captionMarginV: p.renderCaptionMarginV,
    captionOutline: p.renderCaptionOutline,
    captionShadow: p.renderCaptionShadow,
  };
}

/** True when the edit should follow talking-head rules (preset or explicit prompt). */
export function isTalkingHeadEditContext(preset: EditStylePresetId, editingPrompt: string): boolean {
  if (preset === "talking_head") return true;
  return /\btalking[\s-]*head\b|face[\s]+to[\s]+camera|direct[\s]+to[\s]+camera|talking[\s]+to[\s]+camera/i.test(editingPrompt.trim());
}

/** Prompt-only signal (used to auto-select the Talking Head preset in the prompt UI). */
export function talkingHeadPromptDetected(editingPrompt: string): boolean {
  return /\btalking[\s-]*head\b|face[\s]+to[\s]+camera|direct[\s]+to[\s]+camera/i.test(editingPrompt.trim());
}
