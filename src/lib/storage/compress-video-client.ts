/**
 * Browser-only: downscale + re-encode to WebM via canvas.captureStream + MediaRecorder.
 * Produces a smaller proxy file for Storage when the original exceeds project limits.
 */

export type CompressVideoProgress = {
  /** 0–1 while encoding (from playback timeline). */
  ratio: number;
  /** Longest edge cap for this encode pass (e.g. 1280 ≈ 720p class, 960 ≈ 540p). */
  maxLongSide: number;
};

export type CompressVideoClientResult =
  | {
      ok: true;
      file: File;
      mimeType: string;
      inputBytes: number;
      outputBytes: number;
      /** Longest edge used for the successful encode. */
      maxLongSideUsed: number;
    }
  | { ok: false; reason: string };

function pickMimeType(): string | null {
  const candidates = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  for (const c of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(c)) return c;
  }
  return typeof MediaRecorder !== "undefined" ? "video/webm" : null;
}

function baseNameFromFile(file: File): string {
  const n = file.name.replace(/\.[^.]+$/, "");
  return n || "video";
}

function startingBitrateForLongSide(maxLongSide: number): number {
  if (maxLongSide <= 960) return 1_600_000;
  return 2_600_000;
}

/**
 * Re-encodes `file` at reduced resolution / bitrate so it can fit under `maxBytes`.
 * Tries ~720p (1280px long edge) then ~540p (960px) with stepped bitrates.
 */
export async function compressVideoForUploadProxy(
  file: File,
  params: {
    maxBytes: number;
    onProgress?: (p: CompressVideoProgress) => void;
  },
): Promise<CompressVideoClientResult> {
  const targetBytes = Math.min(params.maxBytes, Math.max(8 * 1024 * 1024, params.maxBytes * 0.92));

  const mimeType = pickMimeType();
  if (!mimeType) {
    return { ok: false, reason: "This browser cannot encode WebM (MediaRecorder not supported)." };
  }

  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.setAttribute("playsinline", "true");
  const url = URL.createObjectURL(file);

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("Could not read the video file."));
      video.src = url;
      video.load();
    });

    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    if (!vw || !vh) {
      return { ok: false, reason: "Could not read video dimensions for compression." };
    }

    const cap = (HTMLVideoElement.prototype as unknown as { captureStream?: (fps?: number) => MediaStream })
      .captureStream;
    if (typeof cap !== "function") {
      return { ok: false, reason: "This browser does not support video.captureStream() for compression." };
    }

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { ok: false, reason: "Could not create canvas for compression." };
    }

    const maxLongSides = [1280, 960] as const;

    for (const maxLongSide of maxLongSides) {
      const long = Math.max(vw, vh);
      const scale = Math.min(1, maxLongSide / long);
      const cw = Math.max(2, Math.round(vw * scale) & ~1);
      const ch = Math.max(2, Math.round(vh * scale) & ~1);
      canvas.width = cw;
      canvas.height = ch;

      let bits = startingBitrateForLongSide(maxLongSide);
      for (let attempt = 0; attempt < 5; attempt++) {
        params.onProgress?.({ ratio: 0, maxLongSide });

        video.pause();
        video.currentTime = 0;
        await new Promise<void>((resolve) => {
          const onSeeked = () => {
            video.removeEventListener("seeked", onSeeked);
            resolve();
          };
          video.addEventListener("seeked", onSeeked);
        });

        const vStream = cap.call(video, 24) as MediaStream;
        const canvasStream = canvas.captureStream(24);
        const outStream = new MediaStream();
        for (const t of canvasStream.getVideoTracks()) outStream.addTrack(t);
        for (const t of vStream.getAudioTracks()) outStream.addTrack(t);

        const chunks: Blob[] = [];
        let rec: MediaRecorder;
        try {
          rec = new MediaRecorder(outStream, { mimeType, videoBitsPerSecond: bits });
        } catch {
          for (const t of outStream.getTracks()) t.stop();
          return { ok: false, reason: "Could not start video encoder (try another browser or file)." };
        }

        rec.ondataavailable = (e) => {
          if (e.data.size > 0) chunks.push(e.data);
        };

        const stopped = new Promise<void>((resolve) => {
          rec.onstop = () => resolve();
        });

        let rafId = 0;
        const draw = () => {
          if (video.ended) return;
          ctx.drawImage(video, 0, 0, cw, ch);
          rafId = requestAnimationFrame(draw);
        };
        rafId = requestAnimationFrame(draw);

        let lastProgressEmit = 0;
        const onTime = () => {
          const d = video.duration;
          if (d > 0 && params.onProgress) {
            const now = performance.now();
            if (now - lastProgressEmit > 120) {
              lastProgressEmit = now;
              params.onProgress({ ratio: Math.min(0.99, video.currentTime / d), maxLongSide });
            }
          }
        };
        video.addEventListener("timeupdate", onTime);

        rec.start(400);
        try {
          await video.play();
          await new Promise<void>((resolve, reject) => {
            video.onended = () => resolve();
            video.onerror = () => reject(new Error("Playback failed during compression."));
          });
        } catch (e) {
          cancelAnimationFrame(rafId);
          video.removeEventListener("timeupdate", onTime);
          try {
            rec.stop();
          } catch {
            /* */
          }
          for (const t of outStream.getTracks()) t.stop();
          const msg = e instanceof Error ? e.message : "Playback failed.";
          return { ok: false, reason: msg };
        }

        cancelAnimationFrame(rafId);
        video.removeEventListener("timeupdate", onTime);
        rec.stop();
        await stopped;
        for (const t of outStream.getTracks()) t.stop();

        params.onProgress?.({ ratio: 1, maxLongSide });

        const blob = new Blob(chunks, { type: mimeType.split(";")[0] || "video/webm" });
        if (blob.size < 32_768) {
          bits = Math.max(500_000, Math.floor(bits * 0.5));
          continue;
        }
        if (blob.size <= targetBytes && blob.size <= params.maxBytes) {
          const outName = `${baseNameFromFile(file)}-creatr-proxy.webm`;
          const outFile = new File([blob], outName, { type: blob.type || "video/webm", lastModified: Date.now() });
          return {
            ok: true,
            file: outFile,
            mimeType: outFile.type,
            inputBytes: file.size,
            outputBytes: outFile.size,
            maxLongSideUsed: maxLongSide,
          };
        }
        bits = Math.max(450_000, Math.floor(bits * 0.62));
      }
    }

    return { ok: false, reason: "Compressed file was still too large. Try a shorter clip or lower source resolution." };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Compression failed.";
    return { ok: false, reason: msg };
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute("src");
    video.load();
  }
}
