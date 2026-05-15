import type { TranscriptSegment } from "@/lib/project/brief";

/**
 * Server-only: OpenAI Whisper transcription.
 * Import only from Route Handlers or Server Actions (uses OPENAI_API_KEY).
 */

type WhisperVerboseSegment = {
  start: number;
  end: number;
  text: string;
};

type WhisperVerboseJson = {
  text?: string;
  language?: string;
  segments?: WhisperVerboseSegment[];
};

const WHISPER_MAX_BYTES = 25 * 1024 * 1024;

export async function transcribeWithWhisper(params: {
  file: Blob;
  filename: string;
}): Promise<{ text: string; language: string | null; segments: TranscriptSegment[] }> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey?.trim()) {
    throw new Error("OPENAI_API_KEY is not configured.");
  }

  if (params.file.size > WHISPER_MAX_BYTES) {
    throw new Error(
      `File is ${Math.round(params.file.size / (1024 * 1024))} MB. OpenAI Whisper accepts at most ${WHISPER_MAX_BYTES / (1024 * 1024)} MB.`,
    );
  }

  const form = new FormData();
  form.append("file", params.file, params.filename);
  form.append("model", "whisper-1");
  form.append("response_format", "verbose_json");

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });

  const raw = await res.text();
  if (!res.ok) {
    let message = raw.slice(0, 500);
    try {
      const j = JSON.parse(raw) as { error?: { message?: string } };
      if (j?.error?.message) message = j.error.message;
    } catch {
      /* keep raw slice */
    }
    throw new Error(`OpenAI transcription failed (${res.status}): ${message}`);
  }

  let parsed: WhisperVerboseJson;
  try {
    parsed = JSON.parse(raw) as WhisperVerboseJson;
  } catch {
    throw new Error("OpenAI returned invalid JSON.");
  }

  const text = typeof parsed.text === "string" ? parsed.text.trim() : "";
  const segments = (parsed.segments ?? [])
    .map((s) => ({
      start: typeof s.start === "number" ? s.start : 0,
      end: typeof s.end === "number" ? s.end : 0,
      text: typeof s.text === "string" ? s.text.trim() : "",
    }))
    .filter((s) => s.text.length > 0);

  return {
    text,
    language: typeof parsed.language === "string" ? parsed.language : null,
    segments,
  };
}
