/**
 * Server-only: multimodal OpenAI classification of short-form video content.
 */

import type { ExtractedVideoFrame } from "@/lib/ai/extract-video-frames";
import type { TranscriptSegment, VideoAnalysis, VideoContentType, BriefStyle } from "@/lib/project/brief";
import { VIDEO_CONTENT_TYPE_IDS } from "@/lib/project/brief";
import type { EditStylePresetId } from "@/lib/project/edit-style-presets";
import { formatEditStylePresetForPrompt, isStorytellingFrameworkEditPreset } from "@/lib/project/edit-style-presets";
import { inferViralPsychologySnapshot } from "@/lib/psychology/viral-intelligence";

export type VideoAnalysisInput = {
  editingPrompt: string;
  editStylePreset: EditStylePresetId;
  transcript?: string | null;
  transcriptSegments?: TranscriptSegment[] | null;
  /** e.g. `userId/file.mp4` */
  storagePath: string;
  /** From FFmpeg probe. */
  metadataSummary: string;
  durationSec?: number | null;
  width?: number | null;
  height?: number | null;
  /** From project brief visual style; enables storytelling beat scan with vlog style. */
  briefStyle?: BriefStyle | null;
  frames: ExtractedVideoFrame[];
};

const MAX_TRANSCRIPT = 12_000;

function buildTranscriptBlock(input: VideoAnalysisInput): string {
  let raw = typeof input.transcript === "string" ? input.transcript.trim() : "";
  if (!raw && Array.isArray(input.transcriptSegments) && input.transcriptSegments.length > 0) {
    raw = input.transcriptSegments
      .map((s) => `[${s.start.toFixed(1)}–${s.end.toFixed(1)}s] ${s.text.trim()}`)
      .join("\n");
  }
  if (!raw) return "No transcript text was provided; rely on visuals, filename, and user prompt.";
  if (raw.length <= MAX_TRANSCRIPT) return raw;
  return `${raw.slice(0, MAX_TRANSCRIPT)}\n\n[Transcript truncated.]`;
}

function coerceAnalysis(obj: unknown): VideoAnalysis | null {
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  const rawType = typeof o.contentType === "string" ? o.contentType.trim() : "";
  const contentType = (VIDEO_CONTENT_TYPE_IDS as readonly string[]).includes(rawType)
    ? (rawType as VideoContentType)
    : ("unknown" as VideoContentType);

  let confidence = typeof o.confidence === "number" ? o.confidence : Number(o.confidence);
  if (!Number.isFinite(confidence)) confidence = 0.5;
  confidence = Math.min(1, Math.max(0, confidence));

  const str = (k: string) => {
    const v = o[k];
    return typeof v === "string" ? v.trim() : v != null && typeof v !== "object" ? String(v).trim() : "";
  };

  const analysis: VideoAnalysis = {
    contentType,
    confidence,
    explanation: str("explanation") || "No explanation returned.",
    visualNotes: str("visualNotes") || "—",
    audioTranscriptNotes: str("audioTranscriptNotes") || "—",
    recommendedEditStyle: str("recommendedEditStyle") || "—",
  };
  return analysis;
}

type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export async function analyzeVideoWithOpenAI(input: VideoAnalysisInput): Promise<{
  analysis: VideoAnalysis;
  model: string;
}> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey?.trim()) {
    throw new Error("OPENAI_API_KEY is not configured.");
  }

  const model = process.env.OPENAI_VIDEO_ANALYSIS_MODEL?.trim() || "gpt-4o-mini";

  const storyScan =
    isStorytellingFrameworkEditPreset(input.editStylePreset) || input.briefStyle === "vlog";

  const allowed = VIDEO_CONTENT_TYPE_IDS.join(", ");
  const system = `You classify short-form social video content for editors.
Return a single JSON object (no markdown) with exactly these keys:
- contentType: one of [${allowed}]
- confidence: number from 0 to 1 (how sure you are)
- explanation: one short paragraph for the producer
- visualNotes: what you see in the frames (setting, subjects, lighting, camera work)
- audioTranscriptNotes: what speech/audio or transcript suggests (tone, topic); note if transcript missing
- recommendedEditStyle: one line suggesting how to cut/pace this type (not full edit instructions)

In explanation, you may briefly name dominant viewer motivations (e.g. curiosity, identity, payoff) when the evidence supports it — stay factual; do not invent psychology or copy any creator’s style.

Use the provided images as evidence. If visuals are ambiguous, lower confidence and prefer "unknown" or the broadest fitting category.${
    storyScan
      ? `

Story beat scan (structure only; stay factual to frames and transcript — do not invent events, dialogue, or locations; do not echo example stories):
Across visualNotes and audioTranscriptNotes, weave in short editor-facing phrases where relevant for: physical location of the moment, visible action or movement, a simple plausible human tension (plain language, cautious if unstated), emotion via observable posture/gesture/pacing (not abstract emotion labels alone), and exact transcript wording when speech is present. Keep compact.`
      : ""
  }`;

  const textBlock = `User creative prompt:
${input.editingPrompt.trim()}

${formatEditStylePresetForPrompt(input.editStylePreset)}

Storage path (filename context): ${input.storagePath}
Video metadata: ${input.metadataSummary}
${input.durationSec != null ? `Duration (sec): ${input.durationSec.toFixed(2)}` : ""}
${input.width && input.height ? `Resolution: ${input.width}×${input.height}` : ""}

Transcript / captions:
${buildTranscriptBlock(input)}

Attached: ${input.frames.length} frame(s) sampled from the video at labeled times.`;

  const userContent: ChatContentPart[] = [{ type: "text", text: textBlock }];
  for (const f of input.frames) {
    userContent.push({
      type: "image_url",
      image_url: { url: `data:image/jpeg;base64,${f.jpegBase64}` },
    });
  }

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.35,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: userContent },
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

  let parsed: { choices?: { message?: { content?: unknown } }[] };
  try {
    parsed = JSON.parse(rawText) as typeof parsed;
  } catch {
    throw new Error("OpenAI returned invalid JSON envelope.");
  }

  const message = parsed.choices?.[0]?.message;
  let contentStr = "";
  if (typeof message?.content === "string") {
    contentStr = message.content;
  } else if (Array.isArray(message?.content)) {
    const parts = message!.content as { type?: string; text?: string }[];
    contentStr = parts
      .filter((p) => p.type === "text" && typeof p.text === "string")
      .map((p) => p.text)
      .join("\n");
  }
  if (!contentStr.trim()) {
    throw new Error("OpenAI returned an empty message.");
  }

  let inner: unknown;
  try {
    inner = JSON.parse(contentStr) as unknown;
  } catch {
    throw new Error("OpenAI did not return valid JSON in message content.");
  }

  const analysis = coerceAnalysis(inner);
  if (!analysis) {
    throw new Error("Could not parse video analysis JSON.");
  }

  analysis.psychology = inferViralPsychologySnapshot({
    editingPrompt: input.editingPrompt,
    transcript: input.transcript,
    transcriptSegments: input.transcriptSegments,
    videoContentType: analysis.contentType,
    analysisExplanation: analysis.explanation,
    visualNotes: analysis.visualNotes,
    audioTranscriptNotes: analysis.audioTranscriptNotes,
  });

  return { analysis, model };
}
