import { NextResponse } from "next/server";

import { sanitizeMusicIdForRender, sanitizeSfxIdsForRender } from "@/lib/audio/public-catalog";
import { generateEditTimelineWithOpenAI } from "@/lib/ai/edit-timeline-plan";
import { createClient } from "@/lib/supabase/server";
import {
  AI_DIRECTOR_STORYTELLING_KEYS,
  type AiDirectorPlan,
  type BriefLengthSec,
  type BriefMood,
  type BriefPlatform,
  type BriefStyle,
  LENGTH_OPTIONS,
  MOOD_OPTIONS,
  PLATFORM_OPTIONS,
  STYLE_OPTIONS,
  parseTranscriptSegments,
} from "@/lib/project/brief";
import { parseVideoAnalysis } from "@/lib/project/parse-video-analysis";
import { enrichVideoAnalysisWithPsychology } from "@/lib/psychology/viral-intelligence";
import { DEFAULT_EDIT_STYLE_PRESET, isEditStylePresetId } from "@/lib/project/edit-style-presets";

export const runtime = "nodejs";
export const maxDuration = 120;

const PLATFORMS = new Set(PLATFORM_OPTIONS.map((o) => o.id));
const STYLES = new Set(STYLE_OPTIONS.map((o) => o.id));
const MOODS = new Set(MOOD_OPTIONS.map((o) => o.id));
const LENGTHS = new Set(LENGTH_OPTIONS.map((o) => o.id));

const BASE_DIRECTOR_KEYS: (keyof AiDirectorPlan)[] = [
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

function parseAiDirectorPlan(raw: unknown): AiDirectorPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const out = {} as AiDirectorPlan;
  for (const k of BASE_DIRECTOR_KEYS) {
    const v = o[k];
    if (typeof v !== "string" || !v.trim()) return null;
    out[k] = v.trim();
  }
  for (const k of AI_DIRECTOR_STORYTELLING_KEYS) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim();
  }
  return out;
}

export async function POST(req: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false as const, error: "Sign in required." }, { status: 401 });
    }

    const body = (await req.json()) as Record<string, unknown>;
    const editingPrompt = typeof body.editingPrompt === "string" ? body.editingPrompt.trim() : "";
    if (!editingPrompt) {
      return NextResponse.json({ ok: false as const, error: "Missing editingPrompt." }, { status: 400 });
    }

    const platform = body.platform as BriefPlatform;
    const style = body.style as BriefStyle;
    const mood = body.mood as BriefMood;
    const lengthSec = body.lengthSec as BriefLengthSec;

    if (!PLATFORMS.has(platform)) {
      return NextResponse.json({ ok: false as const, error: "Invalid platform." }, { status: 400 });
    }
    if (!STYLES.has(style)) {
      return NextResponse.json({ ok: false as const, error: "Invalid style." }, { status: 400 });
    }
    if (!MOODS.has(mood)) {
      return NextResponse.json({ ok: false as const, error: "Invalid mood." }, { status: 400 });
    }
    if (!LENGTHS.has(lengthSec)) {
      return NextResponse.json({ ok: false as const, error: "Invalid lengthSec." }, { status: 400 });
    }

    const transcript = typeof body.transcript === "string" ? body.transcript : body.transcript === null ? null : undefined;
    const transcriptSegments = parseTranscriptSegments(body.transcriptSegments);
    let videoAnalysis = parseVideoAnalysis(body.videoAnalysis);
    if (videoAnalysis) {
      videoAnalysis = enrichVideoAnalysisWithPsychology(videoAnalysis, {
        editingPrompt,
        transcript: transcript ?? null,
        transcriptSegments: transcriptSegments ?? null,
      });
    }
    const aiDirectorPlan = parseAiDirectorPlan(body.aiDirectorPlan);

    const editStylePreset = isEditStylePresetId(body.editStylePreset) ? body.editStylePreset : DEFAULT_EDIT_STYLE_PRESET;

    const audioLibraryMusicId = sanitizeMusicIdForRender(body.audioLibraryMusicId);
    const audioLibrarySfxIds = sanitizeSfxIdsForRender(body.audioLibrarySfxIds);
    const selectedHookLine =
      typeof body.selectedHookLine === "string" && body.selectedHookLine.trim().length > 0
        ? body.selectedHookLine.trim()
        : null;

    const { timeline, model } = await generateEditTimelineWithOpenAI({
      editingPrompt,
      editStylePreset,
      platform,
      style,
      mood,
      lengthSec,
      transcript: transcript ?? null,
      transcriptSegments: transcriptSegments ?? null,
      videoAnalysis,
      aiDirectorPlan,
      audioLibraryMusicId,
      audioLibrarySfxIds,
      selectedHookLine,
    });

    const generatedAt = new Date().toISOString();

    return NextResponse.json({
      ok: true as const,
      timeline,
      model,
      generatedAt,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Edit timeline failed.";
    const status =
      msg.includes("OPENAI_API_KEY") || msg.includes("not configured")
        ? 503
        : msg.includes("429") || msg.toLowerCase().includes("rate")
          ? 429
          : 500;
    return NextResponse.json({ ok: false as const, error: msg }, { status });
  }
}
