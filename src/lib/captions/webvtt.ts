import type { TranscriptSegment } from "@/lib/project/brief";

/** Build WebVTT from Whisper-style segments (seconds). */
export function segmentsToWebVtt(segments: TranscriptSegment[]): string {
  let body = "WEBVTT\n\n";
  for (const s of segments) {
    const line = s.text.replace(/\s+/g, " ").trim();
    if (!line) continue;
    body += `${formatVttTimestamp(s.start)} --> ${formatVttTimestamp(s.end)}\n${line}\n\n`;
  }
  return body;
}

function formatVttTimestamp(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const whole = Math.floor(s);
  const ms = Math.min(999, Math.round((s - whole) * 1000));
  return `${pad2(h)}:${pad2(m)}:${pad2(whole)}.${String(ms).padStart(3, "0")}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}
