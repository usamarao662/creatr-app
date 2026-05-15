import { isMusicLibraryId, isSfxLibraryId } from "@/lib/audio/public-catalog";

import type { ProjectBrief } from "./brief";
import {
  DEFAULT_EDIT_STYLE_PRESET,
  isEditStylePresetId,
} from "./edit-style-presets";

function safeJsonParse<T>(raw: string | null): T | null {
  if (raw == null || raw === "") return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Coerce stored JSON (DB or session) into a valid ProjectBrief, or null if unusable. */
export function normalizeProjectBrief(raw: unknown): ProjectBrief | null {
  let parsed: ProjectBrief | null = null;
  if (typeof raw === "string") {
    parsed = safeJsonParse<ProjectBrief>(raw);
  } else if (raw && typeof raw === "object") {
    parsed = raw as ProjectBrief;
  }
  if (!parsed || typeof parsed.editingPrompt !== "string") return null;
  if (!Array.isArray(parsed.videoStoragePaths)) return null;

  let videoOriginalByProxyPath: Record<string, string> | null = null;
  const rawOrig = parsed.videoOriginalByProxyPath;
  if (rawOrig && typeof rawOrig === "object" && !Array.isArray(rawOrig)) {
    const o: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawOrig as Record<string, unknown>)) {
      if (typeof k === "string" && k.length > 0 && typeof v === "string" && v.length > 0) o[k] = v;
    }
    if (Object.keys(o).length > 0) videoOriginalByProxyPath = o;
  }

  const editStylePreset = isEditStylePresetId(parsed.editStylePreset)
    ? parsed.editStylePreset
    : DEFAULT_EDIT_STYLE_PRESET;

  const rawMusic = parsed.audioLibraryMusicId;
  const audioLibraryMusicId =
    typeof rawMusic === "string" && isMusicLibraryId(rawMusic.trim()) ? rawMusic.trim() : null;

  const sfxRaw = parsed.audioLibrarySfxIds;
  const audioLibrarySfxIds: string[] = [];
  if (Array.isArray(sfxRaw)) {
    const seen = new Set<string>();
    for (const x of sfxRaw) {
      if (typeof x !== "string" || !isSfxLibraryId(x) || seen.has(x)) continue;
      seen.add(x);
      audioLibrarySfxIds.push(x);
    }
  }

  return {
    ...parsed,
    editStylePreset,
    audioLibraryMusicId,
    audioLibrarySfxIds,
    videoOriginalByProxyPath,
    videoStoragePaths: parsed.videoStoragePaths.filter(
      (p): p is string => typeof p === "string" && p.length > 0,
    ),
  };
}
