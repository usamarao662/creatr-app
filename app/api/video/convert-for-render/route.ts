import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";

import ffmpeg from "ffmpeg-static";

import { countAudioStreamsWithFallback } from "@/lib/render/ffprobe-resolve";
import { VIDEO_BUCKET } from "@/lib/storage/constants";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 600;
export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);

function resolveFfmpegPath(): string {
  const fromEnv = process.env.FFMPEG_BIN?.trim();
  if (fromEnv) return fromEnv;
  if (ffmpeg) return ffmpeg;
  throw new Error("FFmpeg not found. Set FFMPEG_BIN or install ffmpeg-static.");
}

function isSafeUserStoragePath(objectPath: string, userId: string): boolean {
  if (!objectPath || objectPath.includes("..") || objectPath.includes("\\") || objectPath.startsWith("/")) return false;
  const parts = objectPath.split("/").filter(Boolean);
  if (parts.length < 2) return false;
  return parts[0] === userId;
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return Response.json({ ok: false, error: "Sign in required." }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const storagePath = typeof body.storagePath === "string" ? body.storagePath.trim() : "";
  if (!storagePath || !isSafeUserStoragePath(storagePath, user.id)) {
    return Response.json({ ok: false, error: "Invalid or forbidden storage path." }, { status: 403 });
  }

  let workDir = "";
  try {
    const ffmpegBin = resolveFfmpegPath();

    const { data: blob, error: dlError } = await supabase.storage.from(VIDEO_BUCKET).download(storagePath);
    if (dlError || !blob) {
      return Response.json(
        { ok: false, error: dlError?.message ?? "Could not download source from storage." },
        { status: 400 },
      );
    }

    const buf = Buffer.from(await blob.arrayBuffer());
    workDir = await fs.mkdtemp(path.join(os.tmpdir(), "creatr-convert-"));
    const inExt = path.extname(storagePath) || ".bin";
    const inPath = path.join(workDir, `source${inExt}`);
    const outPath = path.join(workDir, "render-safe.mp4");
    await fs.writeFile(inPath, buf);

    const audioStreams = await countAudioStreamsWithFallback(ffmpegBin, inPath);
    const args: string[] = [
      "-hide_banner",
      "-y",
      "-nostdin",
      "-i",
      inPath,
      "-map",
      "0:v:0",
      "-c:v",
      "libx264",
      "-profile:v",
      "high",
      "-pix_fmt",
      "yuv420p",
      "-preset",
      "fast",
      "-crf",
      "23",
    ];
    if (audioStreams > 0) {
      args.push("-map", "0:a:0", "-c:a", "aac", "-b:a", "128k");
    } else {
      args.push("-an");
    }
    args.push("-movflags", "+faststart", outPath);

    await execFileAsync(ffmpegBin, args, { maxBuffer: 40 * 1024 * 1024, timeout: 600_000 });

    const outStat = await fs.stat(outPath);
    if (!outStat.size) {
      return Response.json({ ok: false, error: "Conversion produced an empty file." }, { status: 500 });
    }

    const outBytes = await fs.readFile(outPath);
    const outKey = `${user.id}/${Date.now()}-render-safe.mp4`;
    const { error: upError } = await supabase.storage.from(VIDEO_BUCKET).upload(outKey, outBytes, {
      contentType: "video/mp4",
      cacheControl: "3600",
      upsert: false,
    });

    if (upError) {
      return Response.json({ ok: false, error: upError.message }, { status: 500 });
    }

    console.log("[creatr-convert] render-safe mp4 uploaded", {
      from: storagePath,
      to: outKey,
      bytes: outBytes.length,
    });

    return Response.json({
      ok: true,
      storagePath: outKey,
      bucket: VIDEO_BUCKET,
      bytes: outBytes.length,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Conversion failed.";
    console.error("[creatr-convert] failed", { storagePath, error: msg });
    return Response.json({ ok: false, error: msg }, { status: 500 });
  } finally {
    if (workDir) {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
