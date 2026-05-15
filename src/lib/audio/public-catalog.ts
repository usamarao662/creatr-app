/**
 * MVP local audio library — files live under /public/audio/music and /public/audio/sfx.
 * Only these ids may be sent to the render API (server resolves paths; no client paths).
 * Keep this module free of Node built-ins so it can be imported from client bundles.
 */

export const MUSIC_CATALOG = [
  { id: "cinematic", label: "Cinematic", category: "Cinematic" as const },
  { id: "travel", label: "Travel", category: "Travel" as const },
  { id: "comedy", label: "Comedy", category: "Comedy" as const },
  { id: "luxury", label: "Luxury", category: "Luxury" as const },
  { id: "energetic", label: "Energetic", category: "Energetic" as const },
  { id: "calm", label: "Calm", category: "Calm" as const },
] as const;

export const SFX_CATALOG = [
  { id: "whoosh", label: "Whoosh", category: "Whoosh" as const },
  { id: "pop", label: "Pop", category: "Pop" as const },
  { id: "camera_shutter", label: "Camera shutter", category: "Camera shutter" as const },
  { id: "hit_impact", label: "Hit / impact", category: "Hit/impact" as const },
  { id: "transition_sweep", label: "Transition sweep", category: "Transition sweep" as const },
  { id: "comedy_drop", label: "Comedy drop", category: "Comedy drop" as const },
] as const;

export type MusicLibraryId = (typeof MUSIC_CATALOG)[number]["id"];
export type SfxLibraryId = (typeof SFX_CATALOG)[number]["id"];

const MUSIC_IDS = new Set<string>(MUSIC_CATALOG.map((m) => m.id));
const SFX_IDS = new Set<string>(SFX_CATALOG.map((s) => s.id));

export function isMusicLibraryId(id: string): id is MusicLibraryId {
  return MUSIC_IDS.has(id);
}

export function isSfxLibraryId(id: string): id is SfxLibraryId {
  return SFX_IDS.has(id);
}

/** Public URL path (leading slash) for browser <audio> src. */
export function publicMusicPath(id: MusicLibraryId): string {
  return `/audio/music/${id}.mp3`;
}

export function publicSfxPath(id: SfxLibraryId): string {
  return `/audio/sfx/${id}.mp3`;
}

export function sanitizeMusicIdForRender(id: unknown): MusicLibraryId | null {
  return typeof id === "string" && isMusicLibraryId(id) ? id : null;
}

export function sanitizeSfxIdsForRender(ids: unknown): SfxLibraryId[] {
  if (!Array.isArray(ids)) return [];
  const out: SfxLibraryId[] = [];
  for (const x of ids) {
    if (typeof x !== "string" || !isSfxLibraryId(x)) continue;
    if (!out.includes(x)) out.push(x);
    if (out.length >= 6) break;
  }
  return out;
}

/** Short block for OpenAI prompts — user selection overrides generic suggestions. */
export function formatAudioLibraryForPrompt(musicId: string | null | undefined, sfxIds: string[] | undefined): string {
  const m = musicId && isMusicLibraryId(musicId) ? musicId : "none";
  const sfx = Array.isArray(sfxIds) ? sfxIds.filter((s): s is SfxLibraryId => typeof s === "string" && isSfxLibraryId(s)) : [];
  return `User audio library (local royalty-free / licensed files only; user choice overrides generic music/SFX suggestions):
- Background music id: ${m}
- Sound effect ids: ${sfx.length ? sfx.join(", ") : "none"}`;
}
