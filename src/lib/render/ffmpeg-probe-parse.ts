/** Parse FFmpeg stderr `Duration: HH:MM:SS.xx` line (shared by render + QA). */

function durationFromHms(h: number, m: number, s: number): number | null {
  if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s)) return null;
  if (h < 0 || m < 0 || s < 0) return null;
  return h * 3600 + m * 60 + s;
}

/**
 * Best-effort duration from FFmpeg/FFprobe text (stderr or stdout).
 * Picks the largest valid `Duration:` that is not `N/A` (some muxers list per-stream lines).
 */
export function parseDurationFromProbe(text: string): number | null {
  if (!text || typeof text !== "string") return null;
  const re = /Duration:\s*(\d+):(\d+):(\d+\.?\d*)/gi;
  let best: number | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const line = m[0] ?? "";
    if (/N\/A/i.test(line)) continue;
    const h = parseInt(m[1], 10);
    const min = parseInt(m[2], 10);
    const sec = parseFloat(m[3]);
    const d = durationFromHms(h, min, sec);
    if (d != null && d > 0) best = best == null ? d : Math.max(best, d);
  }
  return best;
}
