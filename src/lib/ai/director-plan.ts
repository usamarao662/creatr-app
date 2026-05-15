/**
 * Server-only: OpenAI Chat Completions for structured AI Director Plan JSON.
 * Import only from Route Handlers (uses OPENAI_API_KEY).
 */

import {
  AI_DIRECTOR_STORYTELLING_KEYS,
  type AiDirectorPlan,
  type BriefLengthSec,
  type BriefMood,
  type BriefPlatform,
  type BriefStyle,
  type TranscriptSegment,
  type VideoAnalysis,
} from "@/lib/project/brief";
import type { EditStylePresetId } from "@/lib/project/edit-style-presets";
import { formatEditStylePresetForPrompt, isStorytellingFrameworkEditPreset, isTalkingHeadEditContext } from "@/lib/project/edit-style-presets";
import { formatAudioLibraryForPrompt } from "@/lib/audio/public-catalog";
import { DIRECTOR_PLAN_EDITING_PHILOSOPHY } from "@/lib/editing/editing-philosophy";
import { formatPsychologyForPrompt } from "@/lib/psychology/viral-intelligence";

export type DirectorPlanInput = {
  editingPrompt: string;
  editStylePreset: EditStylePresetId;
  platform: BriefPlatform;
  style: BriefStyle;
  mood: BriefMood;
  lengthSec: BriefLengthSec;
  transcript?: string | null;
  transcriptSegments?: TranscriptSegment[] | null;
  /** From Video Analysis layer; improves plan accuracy. */
  videoAnalysis?: VideoAnalysis | null;
  /** User-selected public audio library ids (optional). */
  audioLibraryMusicId?: string | null;
  audioLibrarySfxIds?: string[];
};

const BASE_PLAN_KEYS: (keyof AiDirectorPlan)[] = [
  "hookFirstSeconds",
  "storyStructure",
  "suggestedSceneOrder",
  "pacingNotes",
  "captionStyle",
  "suggestedCuts",
  "soundMusicDirection",
  "platformRetentionTips",
  "finalCtaOrEnding",
];

const MAX_TRANSCRIPT_CHARS = 14_000;

function buildTranscriptBlock(input: DirectorPlanInput): string {
  let raw = typeof input.transcript === "string" ? input.transcript.trim() : "";
  if (!raw && Array.isArray(input.transcriptSegments) && input.transcriptSegments.length > 0) {
    raw = input.transcriptSegments
      .map((s) => `[${s.start.toFixed(1)}–${s.end.toFixed(1)}s] ${s.text.trim()}`)
      .join("\n");
  }
  if (!raw) return "No transcript or captions were provided. Infer hook and structure from the creative prompt and settings only.";
  if (raw.length <= MAX_TRANSCRIPT_CHARS) return raw;
  return `${raw.slice(0, MAX_TRANSCRIPT_CHARS)}\n\n[Transcript truncated for model context.]`;
}

function buildVideoAnalysisBlock(a: VideoAnalysis | null | undefined): string {
  if (!a) {
    return "No automated video analysis was provided; rely on brief, transcript, and user-selected style only.";
  }
  return `Detected content type: ${a.contentType} (confidence ${a.confidence.toFixed(2)})
Explanation: ${a.explanation}
Visual notes: ${a.visualNotes}
Audio / transcript notes: ${a.audioTranscriptNotes}
Recommended edit style (from analysis): ${a.recommendedEditStyle}

${formatPsychologyForPrompt(a.psychology)}`;
}

function coercePlan(obj: unknown, includeStorytelling: boolean): AiDirectorPlan | null {
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  const out = {} as AiDirectorPlan;
  for (const key of BASE_PLAN_KEYS) {
    const v = o[key];
    out[key] = typeof v === "string" ? v.trim() : v != null && typeof v !== "object" ? String(v).trim() : "";
  }
  if (includeStorytelling) {
    for (const key of AI_DIRECTOR_STORYTELLING_KEYS) {
      const v = o[key];
      const s = typeof v === "string" ? v.trim() : v != null && typeof v !== "object" ? String(v).trim() : "";
      out[key] = s || "—";
    }
  }
  const nonempty = BASE_PLAN_KEYS.some((k) => (out[k] ?? "").length > 0);
  return nonempty ? out : null;
}

export async function generateDirectorPlanWithOpenAI(input: DirectorPlanInput): Promise<{
  plan: AiDirectorPlan;
  model: string;
}> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey?.trim()) {
    throw new Error("OPENAI_API_KEY is not configured.");
  }

  const model = process.env.OPENAI_DIRECTOR_MODEL?.trim() || "gpt-4o-mini";
  const transcriptBlock = buildTranscriptBlock(input);
  const analysisBlock = buildVideoAnalysisBlock(input.videoAnalysis);
  const th = isTalkingHeadEditContext(input.editStylePreset, input.editingPrompt.trim());
  const storyFw =
    isStorytellingFrameworkEditPreset(input.editStylePreset) || input.style === "vlog";
  const jsonKeyList = storyFw
    ? `hookFirstSeconds, storyStructure, suggestedSceneOrder, pacingNotes, captionStyle, suggestedCuts, soundMusicDirection, platformRetentionTips, finalCtaOrEnding, ${AI_DIRECTOR_STORYTELLING_KEYS.join(", ")}`
    : "hookFirstSeconds, storyStructure, suggestedSceneOrder, pacingNotes, captionStyle, suggestedCuts, soundMusicDirection, platformRetentionTips, finalCtaOrEnding";

  const system = `You are an expert short-form video director and editor for social platforms.
Return a single JSON object only (no markdown fences) with exactly these string keys:
${jsonKeyList}.

${DIRECTOR_PLAN_EDITING_PHILOSOPHY}

Guidelines:
- hookFirstSeconds: concrete ideas for the first 1–3 seconds to stop the scroll.
- storyStructure: beats or narrative arc that fits the target length.
- suggestedSceneOrder: ordered list or paragraphs describing scene flow (not timestamps unless helpful).
- pacingNotes: rhythm, shot length, where to breathe vs accelerate.
- captionStyle: tone, casing, emoji use, on-screen text habits matching platform.
- suggestedCuts: editorial suggestions (jump cuts, b-roll inserts, L-cuts) — no execution, planning only.
- soundMusicDirection: music genre/mood, sfx, silence; avoid copyrighted titles; suggest vibe/mix.
- platformRetentionTips: platform-specific watch-time habits — prefer curiosity, pacing, and sound-led resets over random visual noise.
- finalCtaOrEnding: closing beat, soft CTA, or loop back to hook.

Each value must be non-empty prose (at least one sentence). Be specific to the user's prompt, platform, style, mood, length, and Edit Style Preset.
When Video analysis is present, align hooks, scene order, pacing, captions, and retention with the detected content type and confidence — treat it as strong prior evidence unless it clearly conflicts with the user's explicit creative prompt (user wins on explicit intent).
When the user audio library lists specific music or SFX ids (not "none"), align soundMusicDirection with those picks; if none are selected, infer mood and SFX ideas from the Edit Style Preset and analysis only (no copyrighted titles).${
    storyFw
      ? `

Storytelling framework (structure only — apply to this clip only; do not copy example stories or template plots; keep every storytelling* field short and practical):
Use five lenses on the strongest on-screen moment: (1) Location — where it physically happens. (2) Action — what moves or happens. (3) Thought — simple human tension in plain language (infer cautiously if unstated). (4) Emotion — show through observable body, gesture, pace, or action — not abstract emotion words alone. (5) Dialogue — exact spoken words only when grounded in the transcript.
Also output these string keys (same object):
- storytellingLocation — the location beat for that moment.
- storytellingAction — the main action beat.
- storytellingThought — inner thought / human tension.
- storytellingEmotionVisible — emotion via visible behavior (not labels like "happy").
- storytellingDialogue — strongest line of dialogue from transcript when available; otherwise "—".
- storytellingZoomMoment — when a subtle zoom would land (one phrase; timing idea only).
- storytellingRemoveContext — what to cut or de-emphasize for clarity.
- storytellingKeepDetail — one specific detail worth preserving.
- storytellingSuggestedHook — one scroll-stopping hook line tied to the strongest story beat.
Align hookFirstSeconds with storytellingSuggestedHook (hookFirstSeconds can expand it). Let captionStyle explain how on-screen text supports dialogue vs. paraphrase. Let suggestedCuts and pacingNotes reflect remove/keep and zoom beats where useful.`
      : ""
  }${
    th
      ? `

Talking-head mode (apply in addition to the guidelines above):
- hookFirstSeconds: include a concrete on-screen hook line for the first 1–3 seconds paired with the opening spoken beat.
- storyStructure: use Hook → Problem or tension → Explanation → Key takeaway → CTA.
- suggestedSceneOrder: single-camera talking beats; flag b-roll insert ideas when the transcript names objects, places, or demos (planning only).
- pacingNotes: prioritize clear speech; remove long pauses and dead air; jump cuts between sentences/thoughts; optional zoom beats on key words (planning only, no face tracking).
- captionStyle: subtitle-heavy, short readable lines; how to emphasize important words.
- suggestedCuts: explicit jump-cut points at sentence/clause boundaries; breath cuts; where a micro-zoom on an important word would help.
- soundMusicDirection: music off or extremely low under voice; duck any bed; prioritize intelligibility (no copyrighted titles).
- finalCtaOrEnding: explicit follow/subscribe/next-step CTA.`
      : ""
  }`;

  const user = `Creative editing prompt:
${input.editingPrompt.trim()}

${formatEditStylePresetForPrompt(input.editStylePreset)}

Platform: ${input.platform}
Visual style (user-selected): ${input.style}
Mood: ${input.mood}
Target length: ${input.lengthSec} seconds

Video analysis (automated):
${analysisBlock}

Transcript / timed captions (may be partial):
${transcriptBlock}

${formatAudioLibraryForPrompt(input.audioLibraryMusicId, input.audioLibrarySfxIds)}`;

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.65,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });

  const rawText = await res.text();
  if (!res.ok) {
    let message = rawText.slice(0, 500);
    try {
      const j = JSON.parse(rawText) as { error?: { message?: string } };
      if (j?.error?.message) message = j.error.message;
    } catch {
      /* keep slice */
    }
    throw new Error(`OpenAI request failed (${res.status}): ${message}`);
  }

  let parsed: { choices?: { message?: { content?: string } }[] };
  try {
    parsed = JSON.parse(rawText) as typeof parsed;
  } catch {
    throw new Error("OpenAI returned invalid JSON envelope.");
  }

  const content = parsed.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("OpenAI returned an empty message.");
  }

  let inner: unknown;
  try {
    inner = JSON.parse(content) as unknown;
  } catch {
    throw new Error("OpenAI did not return valid JSON in message content.");
  }

  const plan = coercePlan(inner, storyFw);
  if (!plan) {
    throw new Error("OpenAI JSON did not include usable director plan fields.");
  }

  return { plan, model };
}
