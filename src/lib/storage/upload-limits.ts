/**
 * Max size for a single object in the `videos` bucket must match your Supabase project:
 * Dashboard → Storage → (global or bucket) **Max file size upload**.
 *
 * Supabase hosted projects often default to **50 MB** unless raised.
 * Set `NEXT_PUBLIC_VIDEO_UPLOAD_MAX_BYTES` to the same number (bytes) so the UI blocks early.
 */

export const DEFAULT_VIDEO_UPLOAD_MAX_BYTES = 50 * 1024 * 1024;

function clampInt(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Math.floor(n)));
}

/** Parse env string as integer bytes; invalid → fallback. */
export function parseVideoUploadMaxBytes(raw: string | undefined, fallback = DEFAULT_VIDEO_UPLOAD_MAX_BYTES): number {
  if (raw == null || !String(raw).trim()) return fallback;
  const n = Number(String(raw).trim());
  if (!Number.isFinite(n) || n < 1024 * 1024) return fallback;
  return clampInt(n, 1024 * 1024, 2 * 1024 * 1024 * 1024);
}

/** Browser: uses `NEXT_PUBLIC_VIDEO_UPLOAD_MAX_BYTES`. Server/build: same env or default. */
export function getVideoUploadMaxBytes(): number {
  return parseVideoUploadMaxBytes(process.env.NEXT_PUBLIC_VIDEO_UPLOAD_MAX_BYTES, DEFAULT_VIDEO_UPLOAD_MAX_BYTES);
}

export function isFileTooLargeForUpload(size: number, maxBytes = getVideoUploadMaxBytes()): boolean {
  return Number.isFinite(size) && size > maxBytes;
}

export const VIDEO_TOO_LARGE_USER_MESSAGE =
  "This video is too large. Please compress or choose a shorter clip.";

export function humanizeStorageError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("maximum allowed size") || m.includes("exceeded the maximum") || m.includes("payload too large")) {
    return VIDEO_TOO_LARGE_USER_MESSAGE;
  }
  return message;
}
