/**
 * Server-only: OpenAI Chat Completions for structured AI Edit Timeline JSON.
 */

import {
  AI_DIRECTOR_STORYTELLING_KEYS,
  type AiDirectorPlan,
  type AiEditTimelinePlan,
  type BriefLengthSec,
  type BriefMood,
  type BriefPlatform,
  type BriefStyle,
  type EditTimelineMarker,
  type EditTimelineSegment,
  type TranscriptSegment,
  type VideoAnalysis,
} from "@/lib/project/brief";
import type { EditStylePresetId } from "@/lib/project/edit-style-presets";
import { formatEditStylePresetForPrompt, isStorytellingFrameworkEditPreset, isTalkingHeadEditContext } from "@/lib/project/edit-style-presets";
import { formatAudioLibraryForPrompt } from "@/lib/audio/public-catalog";
import { EDIT_TIMELINE_EDITING_PHILOSOPHY } from "@/lib/editing/editing-philosophy";
import { formatPsychologyForPrompt } from "@/lib/psychology/viral-intelligence";

export type EditTimelineInput = {
  editingPrompt: string;
  editStylePreset: EditStylePresetId;
  platform: BriefPlatform;
  style: BriefStyle;
  mood: BriefMood;
  lengthSec: BriefLengthSec;
  transcript?: string | null;
  transcriptSegments?: TranscriptSegment[] | null;
  videoAnalysis?: VideoAnalysis | null;
  aiDirectorPlan?: AiDirectorPlan | null;
  audioLibraryMusicId?: string | null;
  audioLibrarySfxIds?: string[];
  /** User-chosen hook; first timeline caption + render burn-in. */
  selectedHookLine?: string | null;
};

const MAX_TRANSCRIPT = 14_000;

function transcriptSpeechSpanEnd(segments: TranscriptSegment[] | null | undefined): number | null {
  if (!segments?.length) return null;
  let m = 0;
  for (const s of segments) {
    if (Number.isFinite(s.end)) m = Math.max(m, s.end);
  }
  return m > 0.25 ? m : null;
}

function talkingHeadTimelineAppendix(maxT: number, spanEnd: number | null): string {
  const scaleLine = spanEnd
    ? `Transcript line timestamps are seconds into the SOURCE clip (speech spans ~0–${spanEnd.toFixed(2)}s). Map a source time t to OUTPUT timeline seconds with outputSec = (t / ${spanEnd.toFixed(3)}) * ${maxT}, clamped to [0, ${maxT}]. Prefer segment boundaries that align to transcript line starts/ends after mapping.`
    : `Use transcript clause boundaries proportionally across [0, ${maxT}] output seconds (no random equal-length blocks).`;
  return `TALKING-HEAD TIMELINE (mandatory for this job):
- ${scaleLine}
- Each segment should cover one speech thought or sentence group; jump cuts between segments (suggestedCutType / transitionSuggestion).
- clipPurpose labels the beat in order toward: Hook → Problem → Explanation → Key point → CTA (use those words where appropriate).
- captionText: subtitle-heavy, short lines; first segment must include an on-screen hook in the first 1–3s of output time.
- pacingInstruction: note pause trimming / breath cuts; call out "zoom key word" beats where emphasis helps (planning only).
- soundMusicInstruction: music off or very low; duck under dialogue.
- When transcript mentions concrete objects or places, clipPurpose may suggest b-roll (planning only).
- Tighten obvious filler and long pauses when the transcript supports it (~20–30% time saved vs rambling only when natural); in pacingInstruction, explicitly flag beats where silence must stay for tension or comedy.`;
}

function buildTranscriptBlock(input: EditTimelineInput): string {
  let raw = typeof input.transcript === "string" ? input.transcript.trim() : "";
  if (!raw && Array.isArray(input.transcriptSegments) && input.transcriptSegments.length > 0) {
    raw = input.transcriptSegments
      .map((s) => `[${s.start.toFixed(1)}–${s.end.toFixed(1)}s] ${s.text.trim()}`)
      .join("\n");
  }
  if (!raw) return "No transcript; infer timing from director plan, analysis, and target length only.";
  if (raw.length <= MAX_TRANSCRIPT) return raw;
  return `${raw.slice(0, MAX_TRANSCRIPT)}\n\n[Transcript truncated.]`;
}

function buildVideoAnalysisBlock(a: VideoAnalysis | null | undefined): string {
  if (!a) return "No video analysis layer.";
  return `Type: ${a.contentType} (confidence ${a.confidence.toFixed(2)})
Explanation: ${a.explanation}
Visual: ${a.visualNotes}
Audio/transcript read: ${a.audioTranscriptNotes}
Recommended style: ${a.recommendedEditStyle}

${formatPsychologyForPrompt(a.psychology)}`;
}

function buildDirectorPlanBlock(p: AiDirectorPlan | null | undefined): string {
  if (!p) return "No AI Director Plan yet; infer structure from brief + transcript + analysis.";
  const lines = [
    `Hook (1–3s ideas): ${p.hookFirstSeconds}`,
    `Story: ${p.storyStructure}`,
    `Scene order: ${p.suggestedSceneOrder}`,
    `Pacing: ${p.pacingNotes}`,
    `Caption style: ${p.captionStyle}`,
    `Cuts: ${p.suggestedCuts}`,
    `Sound/music: ${p.soundMusicDirection}`,
    `Retention: ${p.platformRetentionTips}`,
    `Ending/CTA: ${p.finalCtaOrEnding}`,
  ];
  const storyLines: string[] = [];
  for (const k of AI_DIRECTOR_STORYTELLING_KEYS) {
    const v = p[k];
    if (typeof v === "string" && v.trim()) storyLines.push(`${k}: ${v.trim()}`);
  }
  if (storyLines.length) {
    lines.push("Storytelling breakdown:", ...storyLines);
  }
  return lines.join("\n");
}

function num(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function str(v: unknown, fallback: string): string {
  if (typeof v === "string") return v.trim() || fallback;
  if (v != null && typeof v !== "object") return String(v).trim() || fallback;
  return fallback;
}

function coerceMarker(raw: unknown, fallbackLabel: string, maxSec: number): EditTimelineMarker {
  if (!raw || typeof raw !== "object") {
    return { startSec: 0, endSec: Math.min(2.5, maxSec), label: fallbackLabel, note: "—" };
  }
  const o = raw as Record<string, unknown>;
  let start = num(o.startSec, NaN);
  let end = num(o.endSec, NaN);
  if (!Number.isFinite(start)) start = num(o.start, 0);
  if (!Number.isFinite(end)) end = num(o.end, Math.min(2.5, maxSec));
  start = Math.max(0, Math.min(start, maxSec));
  end = Math.max(0, Math.min(end, maxSec));
  if (end <= start) end = Math.min(maxSec, start + 0.5);
  return {
    startSec: start,
    endSec: end,
    label: str(o.label, fallbackLabel),
    note: str(o.note, "—"),
  };
}

/** Validate/normalize stored or client-supplied timeline JSON (server render, etc.). */
export function coerceTimeline(obj: unknown, lengthSec: BriefLengthSec): AiEditTimelinePlan | null {
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  const rawSegs = o.segments;
  if (!Array.isArray(rawSegs) || rawSegs.length === 0) return null;

  const maxT = lengthSec;
  const segments: EditTimelineSegment[] = [];

  for (const item of rawSegs) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    let start = num(s.startSec, NaN);
    let end = num(s.endSec, NaN);
    if (!Number.isFinite(start)) start = num(s.start, 0);
    if (!Number.isFinite(end)) end = num(s.end, 0);
    start = Math.max(0, Math.min(start, maxT));
    end = Math.max(0, Math.min(end, maxT));
    if (end <= start) end = Math.min(maxT, start + 0.25);
    segments.push({
      startSec: start,
      endSec: end,
      clipPurpose: str(s.clipPurpose, "—"),
      suggestedCutType: str(s.suggestedCutType, "—"),
      captionText: str(s.captionText, "—"),
      pacingInstruction: str(s.pacingInstruction, "—"),
      soundMusicInstruction: str(s.soundMusicInstruction, "—"),
      transitionSuggestion: str(s.transitionSuggestion, "—"),
    });
  }

  if (segments.length === 0) return null;
  segments.sort((a, b) => a.startSec - b.startSec);

  const hookMarker = coerceMarker(o.hookMarker, "HOOK", maxT);
  const endingMarker = coerceMarker(o.endingMarker, "ENDING", maxT);

  return { segments, hookMarker, endingMarker };
}

export async function generateEditTimelineWithOpenAI(input: EditTimelineInput): Promise<{
  timeline: AiEditTimelinePlan;
  model: string;
}> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey?.trim()) {
    throw new Error("OPENAI_API_KEY is not configured.");
  }

  const model = process.env.OPENAI_EDIT_TIMELINE_MODEL?.trim() || "gpt-4o-mini";
  const maxT = input.lengthSec;
  const storyFw =
    isStorytellingFrameworkEditPreset(input.editStylePreset) || input.style === "vlog";

  const system = `You are a senior short-form video editor building a **paper timeline** for a single vertical master of exactly ${maxT} seconds total runtime.
Return one JSON object only (no markdown) with this shape:
{
  "segments": [ {
    "startSec": number,
    "endSec": number,
    "clipPurpose": string,
    "suggestedCutType": string (e.g. jump cut, J-cut, L-cut, match cut, whip pan, insert b-roll, hold on subject),
    "captionText": string (on-screen line for that beat; can be empty string only if truly no caption),
    "pacingInstruction": string,
    "soundMusicInstruction": string,
    "transitionSuggestion": string (into the *next* segment, or "end" for last segment)
  } ],
  "hookMarker": { "startSec", "endSec", "label": "HOOK", "note": string },
  "endingMarker": { "startSec", "endSec", "label": "ENDING", "note": string }
}

Rules:
- All times in seconds, 0 <= startSec < endSec <= ${maxT}.
- Segments must cover the full arc; adjacent segments may touch; avoid large unexplained gaps unless intentional silence.
- First segment(s) should reflect a strong hook; last segment(s) should reflect ending/CTA from the director plan when available.
- Align with transcript timestamps when they exist; paraphrase captionText for clarity.
- hookMarker and endingMarker should sit within the hook and outro windows you believe matter (can overlap segment boundaries).
- This is planning only — no file I/O, no rendering.
- Honor the Edit Style Preset for average shot length feel, caption cadence, transition vocabulary, and hook/outro energy (see user message block).
- ${EDIT_TIMELINE_EDITING_PHILOSOPHY}
- Future-ready: aggregated viral-style metrics (cut density, hook timing) may be supplied later as bias signals — until then, derive pacing only from transcript + director plan (never imitate a specific creator).
- When the user audio library lists specific music or SFX ids (not "none"), soundMusicInstruction and transitionSuggestion must reflect those picks; otherwise infer from preset and director plan only.${
    storyFw
      ? `
- STORY BEATS: Use the director plan's Storytelling breakdown (storytelling* fields when present) to inform clipPurpose, hookMarker/endingMarker notes, and captionText. Prefer observable location/action and transcript-grounded dialogue over abstract labels.
- When Video analysis includes a Psychology block, align hook, curiosity loops, shareable beats, and soundMusicInstruction with those signals (pattern-level only — do not imitate creators).`
      : ""
  }${
    isTalkingHeadEditContext(input.editStylePreset, input.editingPrompt.trim())
      ? `
- TALKING HEAD: do not use arbitrary time blocks — derive segment boundaries from transcript speech (sentence/clause groups) and the mapping note in the user message.`
      : ""
  }`;

  const user = `Creative prompt:
${input.editingPrompt.trim()}

${formatEditStylePresetForPrompt(input.editStylePreset)}

Platform: ${input.platform}
Style: ${input.style}
Mood: ${input.mood}
Target final length: ${maxT} seconds (hard cap for all times)

Video analysis:
${buildVideoAnalysisBlock(input.videoAnalysis)}

AI Director Plan:
${buildDirectorPlanBlock(input.aiDirectorPlan)}

Transcript / timed captions:
${buildTranscriptBlock(input)}
${
  isTalkingHeadEditContext(input.editStylePreset, input.editingPrompt.trim())
    ? `\n${talkingHeadTimelineAppendix(maxT, transcriptSpeechSpanEnd(input.transcriptSegments ?? null))}\n`
    : ""
}
${
  input.selectedHookLine?.trim()
    ? `\nPreferred on-screen hook — use as the first segment's captionText (verbatim or lightly tightened for length; keep meaning): ${input.selectedHookLine.trim()}\n`
    : ""
}
${formatAudioLibraryForPrompt(input.audioLibraryMusicId, input.audioLibrarySfxIds)}`;

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.45,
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
      /* keep */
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

  const timeline = coerceTimeline(inner, input.lengthSec);
  if (!timeline) {
    throw new Error("OpenAI JSON did not include a usable edit timeline.");
  }

  return { timeline, model };
}
