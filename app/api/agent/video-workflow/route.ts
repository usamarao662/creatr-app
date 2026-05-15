import { NextResponse } from "next/server";

import { runVideoAgentWorkflow, type AgentForceFlags, type AgentProgressEvent } from "@/lib/agent/video-agent-workflow";
import {
  LENGTH_OPTIONS,
  MOOD_OPTIONS,
  PLATFORM_OPTIONS,
  STYLE_OPTIONS,
  type ProjectBrief,
} from "@/lib/project/brief";
import { isEditStylePresetId } from "@/lib/project/edit-style-presets";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 900;
export const dynamic = "force-dynamic";

function encodeSse(obj: object): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v != null && typeof v === "object" && !Array.isArray(v);
}

const PLATFORMS = new Set(PLATFORM_OPTIONS.map((o) => o.id));
const STYLES = new Set(STYLE_OPTIONS.map((o) => o.id));
const MOODS = new Set(MOOD_OPTIONS.map((o) => o.id));
const LENGTHS = new Set(LENGTH_OPTIONS.map((o) => o.id));

function isValidBriefShape(b: ProjectBrief): boolean {
  if (!Array.isArray(b.videoStoragePaths) || b.videoStoragePaths.length === 0) return false;
  if (typeof b.editingPrompt !== "string") return false;
  if (!PLATFORMS.has(b.platform)) return false;
  if (!STYLES.has(b.style)) return false;
  if (!MOODS.has(b.mood)) return false;
  if (!LENGTHS.has(b.lengthSec)) return false;
  return isEditStylePresetId(b.editStylePreset);
}

function parseForce(raw: unknown): AgentForceFlags | undefined {
  if (!isRecord(raw)) return undefined;
  const out: AgentForceFlags = {};
  for (const k of ["validate", "transcribe", "analyze", "director", "timeline", "render"] as const) {
    if (raw[k] === true) out[k] = true;
  }
  return Object.keys(out).length ? out : undefined;
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ ok: false as const, error: "Sign in required." }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false as const, error: "Invalid JSON body." }, { status: 400 });
  }

  const goal = typeof body.goal === "string" ? body.goal.trim() : "";
  const briefRaw = body.brief;
  if (!isRecord(briefRaw)) {
    return NextResponse.json({ ok: false as const, error: "Missing brief object." }, { status: 400 });
  }
  const brief = briefRaw as unknown as ProjectBrief;
  if (!isValidBriefShape(brief)) {
    return NextResponse.json(
      { ok: false as const, error: "Invalid brief: complete the prompt flow first (platform, style, mood, length, preset)." },
      { status: 400 },
    );
  }
  if (!goal && !brief.editingPrompt?.trim()) {
    return NextResponse.json(
      { ok: false as const, error: "Add an agent instruction (goal) or a non-empty creative prompt on the brief." },
      { status: 400 },
    );
  }

  const includePlaceholderMusic = body.includePlaceholderMusic === true;
  const force = parseForce(body.force);
  const useAiTimelineRender = body.useAiTimelineRender === true;
  const renderMode = useAiTimelineRender ? ("ai_timeline" as const) : ("safe" as const);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (obj: AgentProgressEvent) => controller.enqueue(encodeSse(obj));
      try {
        await runVideoAgentWorkflow(
          supabase,
          user.id,
          brief,
          {
            goal,
            includePlaceholderMusic,
            force,
            renderMode,
            projectId: typeof brief.id === "string" ? brief.id : undefined,
          },
          send,
        );
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Agent failed.";
        send({ type: "fatal", message: msg });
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
