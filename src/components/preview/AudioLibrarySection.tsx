"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  MUSIC_CATALOG,
  SFX_CATALOG,
  publicMusicPath,
  publicSfxPath,
  type MusicLibraryId,
  type SfxLibraryId,
} from "@/lib/audio/public-catalog";

type Tab = "music" | "sfx";

export type AudioLibraryBriefPatch = {
  audioLibraryMusicId: string | null;
  audioLibrarySfxIds: string[];
};

type Props = {
  musicId: string | null | undefined;
  sfxIds: string[] | undefined;
  onPersist: (patch: AudioLibraryBriefPatch) => void;
};

export function AudioLibrarySection({ musicId, sfxIds, onPersist }: Props) {
  const [tab, setTab] = useState<Tab>("music");
  const previewRef = useRef<HTMLAudioElement | null>(null);
  const [availability, setAvailability] = useState<Record<string, boolean>>({});

  const musicPaths = useMemo(() => MUSIC_CATALOG.map((m) => publicMusicPath(m.id)), []);
  const sfxPaths = useMemo(() => SFX_CATALOG.map((s) => publicSfxPath(s.id)), []);

  useEffect(() => {
    let cancelled = false;
    const paths = [...musicPaths, ...sfxPaths];
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    void (async () => {
      const next: Record<string, boolean> = {};
      await Promise.all(
        paths.map(async (p) => {
          try {
            const res = await fetch(`${origin}${p}`, { method: "HEAD" });
            next[p] = res.ok;
          } catch {
            next[p] = false;
          }
        }),
      );
      if (!cancelled) setAvailability(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [musicPaths, sfxPaths]);

  const selectedMusic = musicId && MUSIC_CATALOG.some((m) => m.id === musicId) ? (musicId as MusicLibraryId) : null;
  const selectedSfx = useMemo(() => {
    const raw = sfxIds ?? [];
    const out: SfxLibraryId[] = [];
    for (const id of raw) {
      if (SFX_CATALOG.some((s) => s.id === id) && !out.includes(id as SfxLibraryId)) {
        out.push(id as SfxLibraryId);
      }
    }
    return out;
  }, [sfxIds]);

  const playPreview = useCallback((url: string) => {
    const el = previewRef.current;
    if (!el) return;
    el.pause();
    el.src = url;
    void el.play().catch(() => {});
  }, []);

  const setMusic = useCallback(
    (id: MusicLibraryId | null) => {
      onPersist({ audioLibraryMusicId: id, audioLibrarySfxIds: selectedSfx });
    },
    [onPersist, selectedSfx],
  );

  const toggleSfx = useCallback(
    (id: SfxLibraryId) => {
      const has = selectedSfx.includes(id);
      const next = has ? selectedSfx.filter((x) => x !== id) : [...selectedSfx, id];
      onPersist({ audioLibraryMusicId: selectedMusic, audioLibrarySfxIds: next });
    },
    [onPersist, selectedMusic, selectedSfx],
  );

  return (
    <section className="rounded-[22px] border border-white/[0.07] bg-zinc-950/40 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-zinc-500">Audio library</p>
          <p className="mt-1 text-sm text-zinc-400">Background music &amp; cuts</p>
        </div>
        <p className="max-w-[280px] text-right text-[11px] leading-snug text-zinc-500">
          Use royalty-free or licensed audio only.
        </p>
      </div>

      <div className="mt-4 flex rounded-xl border border-white/[0.08] bg-black/30 p-1">
        <button
          type="button"
          onClick={() => setTab("music")}
          className={`flex-1 rounded-lg py-2 text-xs font-semibold transition ${
            tab === "music" ? "bg-white/[0.12] text-white" : "text-zinc-500 hover:text-zinc-300"
          }`}
        >
          Music
        </button>
        <button
          type="button"
          onClick={() => setTab("sfx")}
          className={`flex-1 rounded-lg py-2 text-xs font-semibold transition ${
            tab === "sfx" ? "bg-white/[0.12] text-white" : "text-zinc-500 hover:text-zinc-300"
          }`}
        >
          Sound effects
        </button>
      </div>

      <audio ref={previewRef} className="hidden" preload="none" />

      {tab === "music" ? (
        <ul className="mt-4 space-y-2">
          <li>
            <label
              className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition ${
                !selectedMusic
                  ? "border-white/15 bg-white/[0.06] text-white"
                  : "border-white/[0.06] bg-black/20 text-zinc-300 hover:border-white/10"
              }`}
            >
              <input
                type="radio"
                name="creatr-lib-music"
                className="sr-only"
                checked={!selectedMusic}
                onChange={() => setMusic(null)}
              />
              <span className="flex-1">No background music</span>
            </label>
          </li>
          {MUSIC_CATALOG.map((m) => {
            const path = publicMusicPath(m.id);
            const ok = availability[path] === true;
            const checked = selectedMusic === m.id;
            return (
              <li key={m.id}>
                <div
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm ${
                    ok
                      ? checked
                        ? "border-white/15 bg-white/[0.06] text-white"
                        : "border-white/[0.06] bg-black/20 text-zinc-300"
                      : "border-white/[0.05] bg-black/15 text-zinc-600"
                  }`}
                >
                  <label className={`flex min-w-0 flex-1 cursor-pointer items-center gap-3 ${!ok ? "cursor-not-allowed" : ""}`}>
                    <input
                      type="radio"
                      name="creatr-lib-music"
                      className="sr-only"
                      disabled={!ok}
                      checked={checked}
                      onChange={() => ok && setMusic(m.id)}
                    />
                    <span className="min-w-0 truncate">
                      <span className="text-zinc-500">{m.category}</span>
                      <span className="mx-1.5 text-zinc-700">·</span>
                      {m.label}
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={!ok}
                    onClick={() => ok && playPreview(path)}
                    className="shrink-0 rounded-lg border border-white/10 px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-white/[0.06] disabled:opacity-35"
                  >
                    Preview
                  </button>
                </div>
                {!ok ? <p className="mt-1 pl-3 text-[10px] text-zinc-600">Add audio file</p> : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="mt-4 space-y-2">
          {SFX_CATALOG.map((s) => {
            const path = publicSfxPath(s.id);
            const ok = availability[path] === true;
            const checked = selectedSfx.includes(s.id);
            return (
              <li key={s.id}>
                <div
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm ${
                    ok
                      ? "border-white/[0.06] bg-black/20 text-zinc-300"
                      : "border-white/[0.05] bg-black/15 text-zinc-600"
                  }`}
                >
                  <label className={`flex min-w-0 flex-1 cursor-pointer items-center gap-3 ${!ok ? "cursor-not-allowed" : ""}`}>
                    <input
                      type="checkbox"
                      className="h-4 w-4 shrink-0 rounded border-white/20 bg-black/50"
                      disabled={!ok}
                      checked={checked}
                      onChange={() => ok && toggleSfx(s.id)}
                    />
                    <span className="min-w-0 truncate">
                      <span className="text-zinc-500">{s.category}</span>
                      <span className="mx-1.5 text-zinc-700">·</span>
                      {s.label}
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={!ok}
                    onClick={() => ok && playPreview(path)}
                    className="shrink-0 rounded-lg border border-white/10 px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-white/[0.06] disabled:opacity-35"
                  >
                    Preview
                  </button>
                </div>
                {!ok ? <p className="mt-1 pl-3 text-[10px] text-zinc-600">Add audio file</p> : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
