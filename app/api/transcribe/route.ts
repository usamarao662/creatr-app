import { NextResponse } from "next/server";

import { prepareAudioForWhisper } from "@/lib/ai/ffmpeg-audio-for-whisper";
import { transcribeWithWhisper } from "@/lib/ai/whisper-transcribe";
import { createClient } from "@/lib/supabase/server";
import { VIDEO_BUCKET } from "@/lib/storage/constants";

export const runtime = "nodejs";
/** FFmpeg + Whisper can exceed 2 min for long / large sources (tune for your host; Vercel caps vary by plan). */
export const maxDuration = 300;

function isSafeUserVideoPath(path: string, userId: string): boolean {
  if (!path || path.includes("..") || path.includes("\\") || path.startsWith("/")) return false;
  const parts = path.split("/").filter(Boolean);
  if (parts.length < 2) return false;
  return parts[0] === userId;
}

/**
 * POST { "storagePath": "userId/timestamp-name.mp4" }
 * Downloads from Storage (RLS), extracts/compresses audio server-side when needed, then calls Whisper.
 * The object in Supabase is never modified.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { storagePath?: string };
    const storagePath = typeof body.storagePath === "string" ? body.storagePath.trim() : "";
    if (!storagePath) {
      return NextResponse.json({ ok: false as const, error: "Missing storagePath." }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false as const, error: "Sign in required." }, { status: 401 });
    }

    if (!isSafeUserVideoPath(storagePath, user.id)) {
      return NextResponse.json(
        { ok: false as const, error: "You can only transcribe files in your own folder." },
        { status: 403 },
      );
    }

    const { data: blob, error: dlError } = await supabase.storage.from(VIDEO_BUCKET).download(storagePath);
    if (dlError || !blob) {
      return NextResponse.json(
        { ok: false as const, error: dlError?.message ?? "Could not download file from storage." },
        { status: 502 },
      );
    }

    const filename = storagePath.split("/").pop() || "clip.mp4";
    const rawBuffer = Buffer.from(await blob.arrayBuffer());

    const prepared = await prepareAudioForWhisper({
      inputBuffer: rawBuffer,
      originalFilename: filename,
    });

    const result = await transcribeWithWhisper({
      file: prepared.blob,
      filename: prepared.filename,
    });

    return NextResponse.json({
      ok: true as const,
      text: result.text,
      language: result.language,
      segments: result.segments,
      model: "whisper-1",
      sourcePath: storagePath,
      audioPreparedWithFfmpeg: prepared.usedFfmpeg,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Transcription failed.";
    const status =
      msg.includes("OPENAI_API_KEY") || msg.includes("not configured")
        ? 503
        : msg.includes("25 MB") || msg.includes("Whisper limit")
          ? 413
          : msg.includes("FFmpeg") || msg.includes("ffmpeg")
            ? 503
            : 500;
    return NextResponse.json({ ok: false as const, error: msg }, { status });
  }
}
