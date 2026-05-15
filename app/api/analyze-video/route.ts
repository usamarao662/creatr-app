import { NextResponse } from "next/server";

import { extractVideoFramesForAnalysis } from "@/lib/ai/extract-video-frames";
import { analyzeVideoWithOpenAI } from "@/lib/ai/video-analysis";
import { createClient } from "@/lib/supabase/server";
import type { BriefStyle } from "@/lib/project/brief";
import { parseTranscriptSegments, STYLE_OPTIONS } from "@/lib/project/brief";
import { DEFAULT_EDIT_STYLE_PRESET, isEditStylePresetId } from "@/lib/project/edit-style-presets";
import { VIDEO_BUCKET } from "@/lib/storage/constants";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_VIDEO_BYTES = 450 * 1024 * 1024;

const BRIEF_STYLES = new Set<string>(STYLE_OPTIONS.map((o) => o.id));

function isSafeUserVideoPath(path: string, userId: string): boolean {
  if (!path || path.includes("..") || path.includes("\\") || path.startsWith("/")) return false;
  const parts = path.split("/").filter(Boolean);
  if (parts.length < 2) return false;
  return parts[0] === userId;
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
    const storagePath = typeof body.storagePath === "string" ? body.storagePath.trim() : "";
    if (!storagePath) {
      return NextResponse.json({ ok: false as const, error: "Missing storagePath." }, { status: 400 });
    }

    if (!isSafeUserVideoPath(storagePath, user.id)) {
      return NextResponse.json(
        { ok: false as const, error: "You can only analyze files in your own folder." },
        { status: 403 },
      );
    }

    const editingPrompt = typeof body.editingPrompt === "string" ? body.editingPrompt.trim() : "";
    if (!editingPrompt) {
      return NextResponse.json({ ok: false as const, error: "Missing editingPrompt." }, { status: 400 });
    }

    const transcript = typeof body.transcript === "string" ? body.transcript : body.transcript === null ? null : undefined;
    const transcriptSegments = parseTranscriptSegments(body.transcriptSegments);

    const editStylePreset = isEditStylePresetId(body.editStylePreset) ? body.editStylePreset : DEFAULT_EDIT_STYLE_PRESET;
    const rawStyle = body.style;
    const briefStyle =
      typeof rawStyle === "string" && BRIEF_STYLES.has(rawStyle) ? (rawStyle as BriefStyle) : undefined;

    const { data: blob, error: dlError } = await supabase.storage.from(VIDEO_BUCKET).download(storagePath);
    if (dlError || !blob) {
      return NextResponse.json(
        { ok: false as const, error: dlError?.message ?? "Could not download file from storage." },
        { status: 502 },
      );
    }

    const buf = Buffer.from(await blob.arrayBuffer());
    if (buf.length > MAX_VIDEO_BYTES) {
      return NextResponse.json(
        { ok: false as const, error: `Video is too large to analyze server-side (max ${Math.round(MAX_VIDEO_BYTES / (1024 * 1024))} MB).` },
        { status: 413 },
      );
    }

    const filename = storagePath.split("/").pop() || "clip.mp4";

    let frames: { jpegBase64: string; timeLabel: string }[] = [];
    let durationSec: number | null = null;
    let width: number | null = null;
    let height: number | null = null;
    let metadataSummary = `filename ${filename}`;

    try {
      const extracted = await extractVideoFramesForAnalysis({
        inputBuffer: buf,
        originalFilename: filename,
      });
      frames = extracted.frames.map((f) => ({ jpegBase64: f.jpegBase64, timeLabel: f.timeLabel }));
      durationSec = extracted.durationSec;
      width = extracted.width;
      height = extracted.height;
      metadataSummary = extracted.metadataSummary;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Frame extraction failed.";
      metadataSummary = `${metadataSummary} · frame extraction failed (${msg}) — classifying from transcript/prompt/metadata only.`;
    }

    const { analysis, model } = await analyzeVideoWithOpenAI({
      editingPrompt,
      editStylePreset,
      briefStyle: briefStyle ?? null,
      transcript: transcript ?? null,
      transcriptSegments: transcriptSegments ?? null,
      storagePath,
      metadataSummary,
      durationSec,
      width,
      height,
      frames: frames.map((f) => ({ jpegBase64: f.jpegBase64, timeLabel: f.timeLabel })),
    });

    const generatedAt = new Date().toISOString();

    return NextResponse.json({
      ok: true as const,
      analysis,
      model,
      generatedAt,
      frameCount: frames.length,
      sourcePath: storagePath,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Video analysis failed.";
    const status =
      msg.includes("OPENAI_API_KEY") || msg.includes("not configured")
        ? 503
        : msg.includes("429") || msg.toLowerCase().includes("rate")
          ? 429
          : 500;
    return NextResponse.json({ ok: false as const, error: msg }, { status });
  }
}
