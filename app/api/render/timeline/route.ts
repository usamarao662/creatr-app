import { after } from "next/server";

import { sanitizeMusicIdForRender, sanitizeSfxIdsForRender } from "@/lib/audio/public-catalog";
import { coerceTimeline } from "@/lib/ai/edit-timeline-plan";
import { parseVideoAnalysis } from "@/lib/project/parse-video-analysis";
import { enrichVideoAnalysisWithPsychology } from "@/lib/psychology/viral-intelligence";
import type { AiDirectorPlan, AiEditTimelinePlan, BriefLengthSec, VideoAnalysis } from "@/lib/project/brief";
import { LENGTH_OPTIONS, coerceCreatorRenderControls, parseTranscriptSegments } from "@/lib/project/brief";
import { DEFAULT_EDIT_STYLE_PRESET, isEditStylePresetId } from "@/lib/project/edit-style-presets";
import {
  executeTimelineRenderJob,
  type TimelineRenderJobParams,
  type TimelineRenderSink,
} from "@/lib/render/timeline-render-job";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 900;
export const dynamic = "force-dynamic";

const LENGTHS = new Set(LENGTH_OPTIONS.map((o) => o.id));
const MAX_SEGMENTS = 80;

function isSafeUserStoragePath(objectPath: string, userId: string): boolean {
  if (!objectPath || objectPath.includes("..") || objectPath.includes("\\") || objectPath.startsWith("/")) return false;
  const parts = objectPath.split("/").filter(Boolean);
  if (parts.length < 2) return false;
  return parts[0] === userId;
}

function encodeSse(obj: object): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`);
}

function sinkToSse(controller: ReadableStreamDefaultController<Uint8Array>): TimelineRenderSink {
  return (event) => {
    if (event.type === "progress") {
      controller.enqueue(encodeSse({ type: "progress", stage: event.stage, detail: event.detail }));
    } else if (event.type === "complete") {
      controller.enqueue(encodeSse({ type: "progress", stage: "complete", detail: "Export complete" }));
      controller.enqueue(
        encodeSse({
          type: "complete",
          storagePath: event.storagePath,
          bucket: event.bucket,
          generatedAt: event.generatedAt,
        }),
      );
    } else {
      controller.enqueue(encodeSse({ type: "error", message: event.message, diagnostics: event.diagnostics }));
    }
  };
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return new Response(JSON.stringify({ ok: false, error: "Sign in required." }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Invalid JSON body." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const storagePath = typeof body.storagePath === "string" ? body.storagePath.trim() : "";
  const lengthSec = body.lengthSec as BriefLengthSec;
  const includePlaceholderMusic = body.includePlaceholderMusic === true;
  const editStylePreset = isEditStylePresetId(body.editStylePreset) ? body.editStylePreset : DEFAULT_EDIT_STYLE_PRESET;
  const audioMusicId = sanitizeMusicIdForRender(body.audioLibraryMusicId);
  const audioSfxIds = sanitizeSfxIdsForRender(body.audioLibrarySfxIds);
  const transcriptSegments = parseTranscriptSegments(body.transcriptSegments);
  const editingPrompt = typeof body.editingPrompt === "string" ? body.editingPrompt.trim() : "";
  const rawDirector = body.aiDirectorPlan;
  const aiDirectorPlan =
    rawDirector && typeof rawDirector === "object" && !Array.isArray(rawDirector)
      ? (rawDirector as AiDirectorPlan)
      : undefined;
  const renderModeRawEarly = typeof body.renderMode === "string" ? body.renderMode.trim().toLowerCase() : "";
  const renderModeEarly: "safe" | "ai_timeline" | "experimental" =
    renderModeRawEarly === "ai_timeline"
      ? "ai_timeline"
      : renderModeRawEarly === "experimental"
        ? "experimental"
        : "safe";

  let videoAnalysis: VideoAnalysis | null = parseVideoAnalysis(body.videoAnalysis);
  if (videoAnalysis && renderModeEarly !== "safe") {
    videoAnalysis = enrichVideoAnalysisWithPsychology(videoAnalysis, {
      editingPrompt,
      transcript: typeof body.transcript === "string" ? body.transcript : body.transcript === null ? null : undefined,
      transcriptSegments,
    });
  }
  const selectedHookLine =
    typeof body.selectedHookLine === "string" && body.selectedHookLine.trim().length > 0
      ? body.selectedHookLine.trim()
      : undefined;
  const creatorRenderControls = coerceCreatorRenderControls(body.creatorRenderControls);

  const projectIdRaw = typeof body.projectId === "string" ? body.projectId.trim() : "";
  const projectId = projectIdRaw.length > 0 ? projectIdRaw : null;
  const detach = body.detach === true;

  if (!storagePath || !isSafeUserStoragePath(storagePath, user.id)) {
    return new Response(JSON.stringify({ ok: false, error: "Invalid or forbidden storage path." }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  const fallbackRaw = typeof body.fallbackStoragePath === "string" ? body.fallbackStoragePath.trim() : "";
  const fallbackStoragePath =
    fallbackRaw && fallbackRaw !== storagePath && isSafeUserStoragePath(fallbackRaw, user.id) ? fallbackRaw : "";

  const proxyHintRaw = typeof body.clientProxyPathHint === "string" ? body.clientProxyPathHint.trim() : "";
  const clientProxyPathHint =
    proxyHintRaw && proxyHintRaw !== storagePath && isSafeUserStoragePath(proxyHintRaw, user.id)
      ? proxyHintRaw
      : undefined;

  if (!LENGTHS.has(lengthSec)) {
    return new Response(JSON.stringify({ ok: false, error: "Invalid lengthSec." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const renderMode = renderModeEarly;
  console.log(`[creatr-render] selected renderMode: ${renderMode}`);

  let timeline: AiEditTimelinePlan | null = null;
  if (renderMode !== "safe") {
    const coerced = coerceTimeline(body.timeline, lengthSec);
    if (!coerced || coerced.segments.length === 0) {
      return new Response(JSON.stringify({ ok: false, error: "Invalid or empty AI Edit Timeline." }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (coerced.segments.length > MAX_SEGMENTS) {
      return new Response(
        JSON.stringify({ ok: false, error: `Timeline has too many segments (max ${MAX_SEGMENTS}).` }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }
    timeline = coerced;
  }

  const jobParams: TimelineRenderJobParams = {
    supabase,
    userId: user.id,
    projectId,
    storagePath,
    fallbackStoragePath,
    clientProxyPathHint,
    lengthSec,
    renderMode,
    editStylePreset,
    transcriptSegments,
    timeline,
    includePlaceholderMusic,
    audioMusicId,
    audioSfxIds,
    editingPrompt,
    aiDirectorPlan,
    videoAnalysis,
    selectedHookLine,
    creatorRenderControls,
  };

  if (detach && projectId) {
    after(async () => {
      await executeTimelineRenderJob(jobParams, () => {});
    });
    return new Response(JSON.stringify({ ok: true, detached: true, projectId }), {
      status: 202,
      headers: { "Content-Type": "application/json" },
    });
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        await executeTimelineRenderJob(jobParams, sinkToSse(controller));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
