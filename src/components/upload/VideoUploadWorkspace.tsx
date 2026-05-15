"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  UPLOAD_WORKSPACE_RESET_EVENT,
  writePendingOriginalByProxy,
  writePendingVideoPaths,
} from "@/lib/project/brief";
import { createClient } from "@/lib/supabase/client";
import { VIDEO_BUCKET } from "@/lib/storage/constants";
import { listUserVideoPaths } from "@/lib/storage/list-user-videos";
import { compressVideoForUploadProxy } from "@/lib/storage/compress-video-client";
import {
  uploadUserVideoWithProgress,
  type UploadVideoProgressDetail,
  type UploadVideoResult,
} from "@/lib/storage/upload-video";
import {
  DEFAULT_VIDEO_UPLOAD_MAX_BYTES,
  getVideoUploadMaxBytes,
  VIDEO_TOO_LARGE_USER_MESSAGE,
} from "@/lib/storage/upload-limits";

/** Hard cap for client-side handling (memory / stability); separate from Storage limit. */
const MAX_SOURCE_BYTES = 2 * 1024 * 1024 * 1024;
const SIGNED_PREVIEW_SEC = 3600;
/** Limit parallel XHR uploads so bandwidth and CPU are not split across too many connections. */
const UPLOAD_CONCURRENCY = 2;
/** Coalesce progress events to fewer React updates (real bytes/percent only). */
const PROGRESS_THROTTLE_MS = 100;

type RemoteRow = {
  name: string;
  id: string;
  created_at?: string;
  metadata?: Record<string, unknown>;
};

type HealthState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "ok"; host: string; httpStatus: number }
  | { status: "error"; message: string };

type UploadPhase = "proxy" | "original";

type QueueItem = {
  id: string;
  /** Original file from picker (never replaced). */
  file: File;
  sourceBytes: number;
  /** When true and original fits storage cap, upload full-quality copy after proxy. */
  uploadOriginalToCloud: boolean;
  compressionSummary?: string;
  /** True when uploaded proxy is WebM / browser proxy — server render may fail without convert. */
  mayNotRender?: boolean;
  /** 0–100 while status is `compressing`. */
  compressionProgress?: number;
  /** Size of the proxy object uploaded (bytes), when different from source. */
  proxySizeBytes?: number;
  /** Storage path of uploaded proxy (used for AI / preview). */
  storagePath?: string;
  /** Optional full-quality path in Storage when user opted in. */
  originalStoragePath?: string;
  progress: number;
  status: "queued" | "compressing" | "uploading" | "uploaded" | "failed";
  /** When uploading in two steps, which payload is active. */
  uploadPhase?: UploadPhase;
  error?: string;
  previewUrl?: string;
  previewError?: string;
  /** Bytes uploaded / total during XHR (real measurements). */
  uploadedBytes?: number;
  totalBytes?: number;
  /** Instantaneous estimate from byte deltas between throttled UI updates (MB/s). */
  speedMbps?: number | null;
  /** Rough ETA when uploading (seconds). */
  etaSeconds?: number | null;
};

function isProbablyVideo(file: File): boolean {
  if (file.type && file.type.startsWith("video/")) return true;
  return /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(file.name);
}

function computeMayNotRender(uploadFile: File, compressionSummary: string | undefined): boolean {
  const n = uploadFile.name.toLowerCase();
  const mime = uploadFile.type.toLowerCase();
  if (mime.includes("webm") || n.endsWith(".webm")) return true;
  if (compressionSummary?.startsWith("Proxy (")) return true;
  return false;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatMbpsEstimate(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n <= 0) return "—";
  return `${n.toFixed(2)} MB/s`;
}

function formatEtaSeconds(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0 || sec > 3600 * 6) return "—";
  if (sec < 90) return `~${Math.max(1, Math.ceil(sec))}s left`;
  return `~${Math.ceil(sec / 60)}m left`;
}

async function runWithConcurrency<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>) {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let index = 0;
  async function runWorker() {
    while (true) {
      const i = index++;
      if (i >= items.length) break;
      await worker(items[i]);
    }
  }
  await Promise.all(Array.from({ length: limit }, () => runWorker()));
}

function tierLabelFromLongSide(n: number): string {
  if (n <= 960) return "540p";
  return "720p";
}

function isOwnStoragePath(path: string, userId: string): boolean {
  if (!path || path.includes("..") || path.includes("\\") || path.startsWith("/")) return false;
  const parts = path.split("/").filter(Boolean);
  if (parts.length < 2) return false;
  return parts[0] === userId;
}

export function VideoUploadWorkspace() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [userId, setUserId] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [health, setHealth] = useState<HealthState>({ status: "idle" });
  const [remoteRows, setRemoteRows] = useState<RemoteRow[]>([]);
  const [remotePreviewByPath, setRemotePreviewByPath] = useState<Record<string, string>>({});
  const [listError, setListError] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  /** Storage paths under `videos/{userId}/…` selected for the next step (existing uploads, not session queue). */
  const [selectedLibraryPaths, setSelectedLibraryPaths] = useState<string[]>([]);
  const selectedLibraryRef = useRef(selectedLibraryPaths);
  selectedLibraryRef.current = selectedLibraryPaths;
  /** Library drawer open; remote list loaded while open only. */
  const [mediaLibraryOpen, setMediaLibraryOpen] = useState(false);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<{ path: string; title: string } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [libraryDeleteError, setLibraryDeleteError] = useState<string | null>(null);
  const [deleteAllConfirmOpen, setDeleteAllConfirmOpen] = useState(false);
  const [deleteAllBusy, setDeleteAllBusy] = useState(false);
  /** After mount, true triggers CSS transition (drawer slides in). */
  const [libraryDrawerEntered, setLibraryDrawerEntered] = useState(false);
  const [uploadOriginalToCloud, setUploadOriginalToCloud] = useState(false);
  const maxUploadBytes = useMemo(() => getVideoUploadMaxBytes(), []);
  /** Shown right after picker / drop; cleared when at least one file enters the queue. */
  const [pickHint, setPickHint] = useState<string | null>(null);

  const refreshRemote = useCallback(
    async (uid: string) => {
      setListError(null);
      const { paths, error } = await listUserVideoPaths(supabase, uid);
      if (error) {
        setListError(error);
        setRemoteRows([]);
        return;
      }
      const filesOnly: RemoteRow[] = paths.map((path) => ({
        name: path.slice(uid.length + 1),
        id: path,
      }));
      setRemoteRows(filesOnly);

      const previews: Record<string, string> = {};
      await runWithConcurrency(filesOnly, 4, async (row) => {
        const path = row.id;
        const { data: signed, error: signErr } = await supabase.storage
          .from(VIDEO_BUCKET)
          .createSignedUrl(path, SIGNED_PREVIEW_SEC);
        if (!signErr && signed?.signedUrl) previews[path] = signed.signedUrl;
      });
      setRemotePreviewByPath(previews);
    },
    [supabase],
  );

  useEffect(() => {
    let cancelled = false;
    setHealth({ status: "checking" });
    fetch("/api/health/supabase")
      .then(async (res) => {
        const body = (await res.json()) as {
          ok?: boolean;
          projectHost?: string;
          status?: number;
          message?: string;
        };
        if (cancelled) return;
        if (res.ok && body.ok) {
          setHealth({
            status: "ok",
            host: body.projectHost ?? "unknown",
            httpStatus: body.status ?? res.status,
          });
        } else {
          setHealth({ status: "error", message: body.message ?? `HTTP ${res.status}` });
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setHealth({ status: "error", message: e instanceof Error ? e.message : "Health check failed" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUserId(session?.user.id ?? null);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const uid = session?.user.id ?? null;
      setUserId(uid);
      if (!uid) {
        setRemoteRows([]);
        setRemotePreviewByPath({});
        setSelectedLibraryPaths([]);
        setMediaLibraryOpen(false);
        setLibraryLoading(false);
        setLibraryDrawerEntered(false);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [supabase]);

  /** Only prune selections against a loaded library list — not when the drawer is closed (rows cleared). */
  useEffect(() => {
    if (remoteRows.length === 0) return;
    const valid = new Set(remoteRows.map((r) => r.id));
    setSelectedLibraryPaths((prev) => {
      const next = prev.filter((p) => valid.has(p));
      return next.length === prev.length ? prev : next;
    });
  }, [remoteRows]);

  const toggleLibrarySelection = useCallback((path: string) => {
    setSelectedLibraryPaths((prev) => {
      if (prev.includes(path)) return prev.filter((p) => p !== path);
      const next = [...prev, path];
      next.sort();
      return next;
    });
  }, []);

  const reloadMediaLibrary = useCallback(async () => {
    if (!userId) return;
    setLibraryLoading(true);
    setListError(null);
    try {
      await refreshRemote(userId);
    } finally {
      setLibraryLoading(false);
    }
  }, [userId, refreshRemote]);

  const closeMediaLibrary = useCallback(() => {
    setMediaLibraryOpen(false);
    setRemoteRows([]);
    setRemotePreviewByPath({});
    setListError(null);
    setLibraryLoading(false);
    setDeleteConfirm(null);
    setDeleteBusy(false);
    setLibraryDeleteError(null);
    setDeleteAllConfirmOpen(false);
    setDeleteAllBusy(false);
    setLibraryDrawerEntered(false);
  }, []);

  /** Fresh /upload visit: session queue only; library closed; no Supabase list until user opens Library. */
  const resetUploadWorkspaceState = useCallback(() => {
    setQueue([]);
    setSelectedLibraryPaths([]);
    closeMediaLibrary();
    setGlobalError(null);
    setPickHint(null);
    setDragActive(false);
    dragDepthRef.current = 0;
  }, [closeMediaLibrary]);

  useEffect(() => {
    resetUploadWorkspaceState();
    const onWorkspaceReset = () => resetUploadWorkspaceState();
    window.addEventListener(UPLOAD_WORKSPACE_RESET_EVENT, onWorkspaceReset);
    return () => window.removeEventListener(UPLOAD_WORKSPACE_RESET_EVENT, onWorkspaceReset);
  }, [resetUploadWorkspaceState]);

  const openMediaLibrary = useCallback(async () => {
    if (!userId) return;
    setMediaLibraryOpen(true);
    setLibraryDrawerEntered(false);
    setLibraryDeleteError(null);
    setDeleteAllConfirmOpen(false);
    await reloadMediaLibrary();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => setLibraryDrawerEntered(true));
    });
  }, [userId, reloadMediaLibrary]);

  /** Slide-out then clear remote state (backdrop / close control). */
  const requestCloseMediaLibraryDrawer = useCallback(() => {
    if (!mediaLibraryOpen) return;
    setDeleteConfirm(null);
    setDeleteBusy(false);
    setDeleteAllConfirmOpen(false);
    if (!libraryDrawerEntered) {
      closeMediaLibrary();
      return;
    }
    setLibraryDrawerEntered(false);
  }, [mediaLibraryOpen, libraryDrawerEntered, closeMediaLibrary]);

  const onLibraryDrawerTransitionEnd = useCallback(
    (e: React.TransitionEvent<HTMLElement>) => {
      if (e.propertyName !== "transform") return;
      if (libraryDrawerEntered) return;
      if (mediaLibraryOpen) closeMediaLibrary();
    },
    [libraryDrawerEntered, mediaLibraryOpen, closeMediaLibrary],
  );

  const libraryPathsDeletableAll = useMemo(() => {
    if (!userId) return [];
    return remoteRows.map((r) => r.id).filter((p) => isOwnStoragePath(p, userId));
  }, [remoteRows, userId]);

  const confirmDeleteAllLibrary = useCallback(async () => {
    if (!userId || deleteAllBusy) return;
    const paths = libraryPathsDeletableAll;
    if (paths.length === 0) {
      setDeleteAllConfirmOpen(false);
      return;
    }
    setDeleteAllBusy(true);
    setLibraryDeleteError(null);
    const CHUNK = 80;
    for (let i = 0; i < paths.length; i += CHUNK) {
      const slice = paths.slice(i, i + CHUNK);
      const { error } = await supabase.storage.from(VIDEO_BUCKET).remove(slice);
      if (error) {
        setLibraryDeleteError(error.message || "Could not delete all files from Storage.");
        setDeleteAllBusy(false);
        return;
      }
    }
    setDeleteAllBusy(false);
    setDeleteAllConfirmOpen(false);
    setRemoteRows([]);
    setRemotePreviewByPath({});
    setSelectedLibraryPaths([]);
  }, [userId, deleteAllBusy, libraryPathsDeletableAll, supabase]);

  const openLibraryDeleteConfirm = useCallback(
    (storagePath: string, title: string) => {
      if (!userId) return;
      if (!isOwnStoragePath(storagePath, userId)) {
        setLibraryDeleteError("You can only delete files stored under your account.");
        return;
      }
      setLibraryDeleteError(null);
      setDeleteConfirm({ path: storagePath, title });
    },
    [userId],
  );

  const cancelLibraryDelete = useCallback(() => {
    if (deleteBusy) return;
    setDeleteConfirm(null);
  }, [deleteBusy]);

  const confirmLibraryDelete = useCallback(async () => {
    if (!userId || !deleteConfirm) return;
    const { path } = deleteConfirm;
    if (!isOwnStoragePath(path, userId)) {
      setLibraryDeleteError("Cannot delete this path.");
      setDeleteConfirm(null);
      return;
    }
    setDeleteBusy(true);
    setLibraryDeleteError(null);
    const { error } = await supabase.storage.from(VIDEO_BUCKET).remove([path]);
    setDeleteBusy(false);
    if (error) {
      setLibraryDeleteError(error.message || "Could not delete file from Storage.");
      return;
    }
    setRemoteRows((prev) => prev.filter((r) => r.id !== path));
    setRemotePreviewByPath((prev) => {
      if (!(path in prev)) return prev;
      const next = { ...prev };
      delete next[path];
      return next;
    });
    setSelectedLibraryPaths((prev) => (prev.includes(path) ? prev.filter((p) => p !== path) : prev));
    setDeleteConfirm(null);
  }, [userId, deleteConfirm, supabase]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (deleteConfirm) {
        cancelLibraryDelete();
        return;
      }
      if (deleteAllConfirmOpen) {
        if (!deleteAllBusy) setDeleteAllConfirmOpen(false);
        return;
      }
      if (mediaLibraryOpen && libraryDrawerEntered) {
        requestCloseMediaLibraryDrawer();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    deleteConfirm,
    deleteAllConfirmOpen,
    deleteAllBusy,
    mediaLibraryOpen,
    libraryDrawerEntered,
    cancelLibraryDelete,
    requestCloseMediaLibraryDrawer,
  ]);

  useEffect(() => {
    const locked = mediaLibraryOpen || deleteConfirm != null || deleteAllConfirmOpen;
    if (!locked) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mediaLibraryOpen, deleteConfirm, deleteAllConfirmOpen]);

  const runUploads = useCallback(
    async (items: QueueItem[]) => {
      const uid = userId;
      if (!uid) return;

      if (items.length > 0) {
        closeMediaLibrary();
      }

      const uploadOne = async (item: QueueItem) => {
        const source = item.file;
        console.log("[Creatr upload UI] starting:", source.name, "size:", source.size);

        let uploadFile = source;
        let compressionSummary: string | undefined = item.compressionSummary;
        let proxySizeBytes: number | undefined;

        const wantsCompress = source.size > maxUploadBytes * 0.85 || source.size > 8 * 1024 * 1024;

        let lastProgEmit = 0;
        if (wantsCompress) {
          setQueue((prev) =>
            prev.map((x) =>
              x.id === item.id
                ? {
                    ...x,
                    status: "compressing" as const,
                    progress: 0,
                    compressionProgress: 0,
                    error: undefined,
                    uploadedBytes: undefined,
                    totalBytes: undefined,
                    speedMbps: undefined,
                    etaSeconds: null,
                    uploadPhase: undefined,
                  }
                : x,
            ),
          );

          const cr = await compressVideoForUploadProxy(source, {
            maxBytes: maxUploadBytes,
            onProgress: (p) => {
              const now = performance.now();
              if (now - lastProgEmit < 90 && p.ratio < 1) return;
              lastProgEmit = now;
              const pct = Math.min(100, Math.round(p.ratio * 100));
              setQueue((prev) =>
                prev.map((x) =>
                  x.id === item.id
                    ? {
                        ...x,
                        compressionProgress: pct,
                        progress: pct,
                      }
                    : x,
                ),
              );
            },
          });

          if (cr.ok && cr.file.size <= maxUploadBytes) {
            uploadFile = cr.file;
            proxySizeBytes = cr.file.size;
            const tier = tierLabelFromLongSide(cr.maxLongSideUsed);
            compressionSummary = `Proxy (${tier}) · ${formatBytes(cr.inputBytes)} → ${formatBytes(cr.outputBytes)}`;
          } else if (source.size <= maxUploadBytes) {
            uploadFile = source;
            proxySizeBytes = undefined;
            const reason = cr.ok
              ? `Compressed output still over storage limit (${formatBytes(cr.file.size)}).`
              : cr.reason;
            compressionSummary = `Compression unavailable (${reason}). Uploaded original instead.`;
            setGlobalError(
              `"${source.name}": used your original file because proxy encoding did not produce a small enough clip.`,
            );
          } else {
            const detail = cr.ok ? `After compression: ${formatBytes(cr.file.size)}.` : cr.reason;
            const fullMsg = `${detail} ${VIDEO_TOO_LARGE_USER_MESSAGE}`;
            setGlobalError(`Could not prepare "${source.name}" for upload: ${fullMsg.trim()}`);
            setQueue((prev) =>
              prev.map((x) =>
                x.id === item.id
                  ? {
                      ...x,
                      status: "failed" as const,
                      error: fullMsg,
                      progress: 0,
                      compressionProgress: undefined,
                      uploadedBytes: undefined,
                      totalBytes: undefined,
                      speedMbps: undefined,
                      etaSeconds: undefined,
                    }
                  : x,
              ),
            );
            return;
          }
        }

        const signPreviewForPath = async (path: string, previewFileName: string) => {
          const { data: signed, error: signErr } = await supabase.storage
            .from(VIDEO_BUCKET)
            .createSignedUrl(path, SIGNED_PREVIEW_SEC);
          if (signErr) {
            console.error("[Creatr upload UI] createSignedUrl error:", signErr.message);
            setGlobalError(
              `Upload succeeded but preview could not be signed for "${previewFileName}": ${signErr.message}. You can still continue to Prompt with this clip.`,
            );
          } else if (signed?.signedUrl) {
            console.log("[Creatr upload UI] signed preview URL issued for path:", path);
          }
          return { signed, signErr } as const;
        };

        const runXHRUpload = async (uploadPayload: File): Promise<UploadVideoResult> => {
          let pending: UploadVideoProgressDetail | null = null;
          let throttleTimer: ReturnType<typeof setTimeout> | null = null;
          let firstProgress = true;
          const lastForSpeed = { t: 0, loaded: 0 };

          const applyProgress = (d: UploadVideoProgressDetail) => {
            const now = performance.now();
            let speedMbps: number | null = null;
            if (lastForSpeed.t > 0) {
              const dt = (now - lastForSpeed.t) / 1000;
              const dBytes = d.loaded - lastForSpeed.loaded;
              if (dt > 0 && dBytes >= 0) {
                speedMbps = dBytes / dt / (1024 * 1024);
              }
            }
            lastForSpeed.t = now;
            lastForSpeed.loaded = d.loaded;

            setQueue((prev) =>
              prev.map((x) =>
                x.id === item.id
                  ? {
                      ...x,
                      progress: d.percent,
                      uploadedBytes: d.loaded,
                      totalBytes: d.total,
                      speedMbps: speedMbps ?? x.speedMbps,
                      etaSeconds:
                        speedMbps != null && speedMbps > 0.02 && d.total > d.loaded
                          ? (d.total - d.loaded) / (1024 * 1024) / speedMbps
                          : x.etaSeconds,
                    }
                  : x,
              ),
            );
          };

          const scheduleProgress = (d: UploadVideoProgressDetail) => {
            pending = d;
            if (firstProgress) {
              firstProgress = false;
              pending = null;
              applyProgress(d);
              return;
            }
            if (throttleTimer != null) return;
            throttleTimer = setTimeout(() => {
              throttleTimer = null;
              if (pending == null) return;
              const toApply = pending;
              pending = null;
              applyProgress(toApply);
            }, PROGRESS_THROTTLE_MS);
          };

          const result = await uploadUserVideoWithProgress(supabase, uploadPayload, uid, scheduleProgress);

          if (throttleTimer != null) {
            clearTimeout(throttleTimer);
            throttleTimer = null;
          }
          if (pending != null) {
            applyProgress(pending);
            pending = null;
          }
          return result;
        };

        setQueue((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? {
                  ...x,
                  compressionSummary,
                  compressionProgress: undefined,
                  status: "uploading" as const,
                  uploadPhase: "proxy",
                  progress: 0,
                  uploadedBytes: 0,
                  totalBytes: uploadFile.size,
                  speedMbps: null,
                  etaSeconds: null,
                }
              : x,
          ),
        );

        const firstResult = await runXHRUpload(uploadFile);
        if (!firstResult.ok) {
          const fullMsg = [firstResult.message, firstResult.details].filter(Boolean).join(" ");
          console.error("[Creatr upload UI] upload error:", source.name, fullMsg);
          setGlobalError(`Upload failed for "${source.name}" (proxy): ${fullMsg}`);
          setQueue((prev) =>
            prev.map((x) =>
              x.id === item.id
                ? {
                    ...x,
                    status: "failed" as const,
                    error: fullMsg,
                    progress: 0,
                    uploadedBytes: undefined,
                    totalBytes: undefined,
                    speedMbps: undefined,
                    etaSeconds: undefined,
                    uploadPhase: undefined,
                    previewError: undefined,
                  }
                : x,
            ),
          );
          return;
        }

        const proxyPath = firstResult.path;
        const { signed, signErr } = await signPreviewForPath(proxyPath, uploadFile.name);
        const mayFlag = computeMayNotRender(uploadFile, compressionSummary);

        const alsoOriginal =
          item.uploadOriginalToCloud && source.size <= maxUploadBytes && uploadFile !== source;

        if (!alsoOriginal) {
          setQueue((prev) =>
            prev.map((x) =>
              x.id === item.id
                ? {
                    ...x,
                    status: "uploaded" as const,
                    progress: 100,
                    uploadedBytes: uploadFile.size,
                    totalBytes: uploadFile.size,
                    speedMbps: undefined,
                    etaSeconds: undefined,
                    uploadPhase: undefined,
                    storagePath: proxyPath,
                    proxySizeBytes: uploadFile.size,
                    originalStoragePath: undefined,
                    previewUrl: signErr ? undefined : signed?.signedUrl,
                    previewError: signErr ? signErr.message : undefined,
                    compressionSummary,
                    mayNotRender: mayFlag,
                  }
                : x,
            ),
          );
          console.log("[Creatr upload UI] upload success:", source.name, "path:", proxyPath);
          return;
        }

        setQueue((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? {
                  ...x,
                  storagePath: proxyPath,
                  proxySizeBytes: proxySizeBytes ?? uploadFile.size,
                  compressionSummary: `${compressionSummary ?? "Proxy uploaded."} Uploading full-quality copy…`,
                  uploadPhase: "original",
                  status: "uploading" as const,
                  progress: 0,
                  uploadedBytes: 0,
                  totalBytes: source.size,
                  speedMbps: null,
                  etaSeconds: null,
                  previewUrl: signErr ? undefined : signed?.signedUrl,
                  previewError: signErr ? signErr.message : undefined,
                  mayNotRender: mayFlag,
                }
              : x,
          ),
        );

        const originalResult = await runXHRUpload(source);
        if (!originalResult.ok) {
          const fullMsg = [originalResult.message, originalResult.details].filter(Boolean).join(" ");
          setGlobalError(
            `Proxy uploaded, but full-quality upload failed for "${source.name}": ${fullMsg}. Preview and AI still use the proxy.`,
          );
          setQueue((prev) =>
            prev.map((x) =>
              x.id === item.id
                ? {
                    ...x,
                    status: "uploaded" as const,
                    progress: 100,
                    uploadedBytes: uploadFile.size,
                    totalBytes: uploadFile.size,
                    speedMbps: undefined,
                    etaSeconds: undefined,
                    uploadPhase: undefined,
                    originalStoragePath: undefined,
                    storagePath: proxyPath,
                    proxySizeBytes: proxySizeBytes ?? uploadFile.size,
                    previewUrl: signErr ? undefined : signed?.signedUrl,
                    previewError: signErr ? signErr.message : undefined,
                    compressionSummary: `${compressionSummary ?? ""} (Full-quality copy failed)`,
                    mayNotRender: mayFlag,
                  }
                : x,
            ),
          );
          return;
        }

        const origPath = originalResult.path;
        setQueue((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? {
                  ...x,
                  status: "uploaded" as const,
                  progress: 100,
                  uploadedBytes: source.size,
                  totalBytes: source.size,
                  speedMbps: undefined,
                  etaSeconds: undefined,
                  uploadPhase: undefined,
                  storagePath: proxyPath,
                  originalStoragePath: origPath,
                  proxySizeBytes: proxySizeBytes ?? uploadFile.size,
                  previewUrl: signErr ? undefined : signed?.signedUrl,
                  previewError: signErr ? signErr.message : undefined,
                  compressionSummary: `${compressionSummary ?? "Proxy uploaded."} + full-quality copy`,
                  mayNotRender: mayFlag,
                }
              : x,
          ),
        );
        console.log("[Creatr upload UI] upload success:", source.name, "proxy:", proxyPath, "original:", origPath);
      };

      await runWithConcurrency(items, UPLOAD_CONCURRENCY, uploadOne);
    },
    [supabase, userId, closeMediaLibrary, maxUploadBytes],
  );

  const retryUpload = useCallback(
    (itemId: string) => {
      setGlobalError(null);
      const target = queueRef.current.find((x) => x.id === itemId);
      if (!target || target.status !== "failed") return;
      const reset: QueueItem = {
        ...target,
        status: "queued",
        progress: 0,
        compressionProgress: undefined,
        uploadedBytes: undefined,
        totalBytes: undefined,
        speedMbps: undefined,
        etaSeconds: undefined,
        error: undefined,
        storagePath: undefined,
        originalStoragePath: undefined,
        proxySizeBytes: undefined,
        previewUrl: undefined,
        previewError: undefined,
        compressionSummary: undefined,
        uploadPhase: undefined,
        mayNotRender: undefined,
      };
      setQueue((prev) => prev.map((x) => (x.id === itemId ? reset : x)));
      void runUploads([reset]);
    },
    [runUploads],
  );

  const enqueueFiles = useCallback(
    (files: FileList | File[]) => {
      if (!userId) {
        setGlobalError("Sign in to upload videos to your private folder.");
        return;
      }

      const skipped: string[] = [];
      const tooLargeSource: string[] = [];
      const originalTooBig: string[] = [];
      const next: QueueItem[] = [];
      const picked = Array.from(files);
      if (picked.length > 0) {
        const total = picked.reduce((s, f) => s + f.size, 0);
        setPickHint(
          picked.length === 1
            ? `${picked[0].name} · ${formatBytes(picked[0].size)}`
            : `${picked.length} files · ${formatBytes(total)} total`,
        );
      }

      for (const file of picked) {
        if (!isProbablyVideo(file)) {
          skipped.push(file.name);
          continue;
        }
        if (!Number.isFinite(file.size) || file.size < 0) {
          skipped.push(`${file.name} (invalid size)`);
          continue;
        }
        if (file.size > MAX_SOURCE_BYTES) {
          tooLargeSource.push(file.name);
          continue;
        }
        if (uploadOriginalToCloud && file.size > maxUploadBytes) {
          originalTooBig.push(file.name);
        }
        next.push({
          id: crypto.randomUUID(),
          file,
          sourceBytes: file.size,
          uploadOriginalToCloud,
          progress: 0,
          status: "queued",
        });
      }

      const hints: string[] = [];
      if (skipped.length) {
        hints.push(
          skipped.length === 1
            ? `Skipped (not a video): ${skipped[0]}`
            : `Skipped ${skipped.length} non-video files (e.g. ${skipped.slice(0, 3).join(", ")}${skipped.length > 3 ? "…" : ""})`,
        );
      }
      if (tooLargeSource.length) {
        hints.push(
          tooLargeSource.length === 1
            ? `Too large to process in the browser (max ${formatBytes(MAX_SOURCE_BYTES)}): ${tooLargeSource[0]}`
            : `${tooLargeSource.length} files exceed the browser size limit.`,
        );
      }
      if (originalTooBig.length) {
        hints.push(
          originalTooBig.length === 1
            ? `"${originalTooBig[0]}" is over ${formatBytes(maxUploadBytes)} — only the proxy will be uploaded to Creatr (full-quality copy requires a smaller original or a higher Storage limit).`
            : `${originalTooBig.length} files are too large for the optional full-quality cloud copy; proxies will upload normally.`,
        );
      }
      setGlobalError(hints.length ? hints.join(" ") : null);

      if (next.length === 0) return;
      setPickHint(null);
      closeMediaLibrary();
      setQueue((prev) => [...next, ...prev]);
      void runUploads(next);
    },
    [userId, runUploads, closeMediaLibrary, maxUploadBytes, uploadOriginalToCloud],
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      dragDepthRef.current = 0;
      setDragActive(false);
      if (e.dataTransfer.files?.length) enqueueFiles(e.dataTransfer.files);
    },
    [enqueueFiles],
  );

  const goToPrompt = useCallback(() => {
    const originals: Record<string, string> = {};
    for (const q of queueRef.current) {
      if (
        q.status === "uploaded" &&
        q.storagePath &&
        q.originalStoragePath &&
        q.originalStoragePath !== q.storagePath
      ) {
        originals[q.storagePath] = q.originalStoragePath;
      }
    }
    const sessionPaths = queueRef.current
      .filter((q) => q.status === "uploaded" && q.storagePath)
      .map((q) => q.storagePath as string);
    const libraryPaths = selectedLibraryRef.current;
    const seen = new Set<string>();
    const paths: string[] = [];
    for (const p of sessionPaths) {
      if (!seen.has(p)) {
        seen.add(p);
        paths.push(p);
      }
    }
    for (const p of libraryPaths) {
      if (!seen.has(p)) {
        seen.add(p);
        paths.push(p);
      }
    }
    if (paths.length === 0) {
      setGlobalError(
        "Upload at least one video in this session, or open Library, choose stored clip(s), then continue.",
      );
      return;
    }
    setGlobalError(null);
    writePendingVideoPaths(paths);
    writePendingOriginalByProxy(originals);
    router.push("/prompt");
  }, [router]);

  const sessionCards = useMemo(
    () =>
      queue.map((q) => ({
        key: q.id,
        queueId: q.id,
        title: q.file.name,
        sourceBytes: q.sourceBytes,
        compressionSummary: q.compressionSummary,
        compressionProgress: q.compressionProgress,
        proxySizeBytes: q.proxySizeBytes,
        originalStoragePath: q.originalStoragePath,
        uploadPhase: q.uploadPhase,
        uploadOriginalToCloud: q.uploadOriginalToCloud,
        progress: q.progress,
        status: q.status,
        error: q.error,
        previewUrl: q.previewUrl,
        previewError: q.previewError,
        storagePath: q.storagePath,
        uploadedBytes: q.uploadedBytes,
        totalBytes: q.totalBytes,
        speedMbps: q.speedMbps,
        etaSeconds: q.etaSeconds,
        mayNotRender: q.mayNotRender,
      })),
    [queue],
  );

  const libraryCards = useMemo(() => {
    const fromRemote = remoteRows.map((row) => {
      const path = row.id;
      return {
        key: `remote-${path}`,
        queueId: null as string | null,
        title: row.name,
        size: null as number | null,
        progress: 100,
        status: "uploaded" as const,
        error: undefined as string | undefined,
        previewUrl: remotePreviewByPath[path],
        previewError: undefined as string | undefined,
        storagePath: path,
        uploadedBytes: undefined as number | undefined,
        totalBytes: undefined as number | undefined,
        speedMbps: undefined as number | null | undefined,
      };
    });
    const queuePaths = new Set<string>();
    for (const q of queue) {
      if (q.storagePath) queuePaths.add(q.storagePath);
      if (q.originalStoragePath) queuePaths.add(q.originalStoragePath);
    }
    return fromRemote.filter((r) => r.storagePath && !queuePaths.has(r.storagePath));
  }, [queue, remoteRows, remotePreviewByPath]);

  const sessionUploadedCount = useMemo(
    () => queue.filter((q) => q.status === "uploaded" && q.storagePath).length,
    [queue],
  );
  const librarySelectedCount = selectedLibraryPaths.length;

  return (
    <div className="page-shell relative z-10 min-h-[80vh] w-full pb-16 pt-4 md:pb-24 md:pt-8">
      <div className="mx-auto w-full max-w-2xl px-4 sm:px-6">
        <header className="mb-12 flex items-start justify-between gap-6">
          <div className="min-w-0">
            <p className="text-[10px] font-medium uppercase tracking-[0.42em] text-zinc-600">Creatr</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white md:text-4xl">Upload</h1>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-zinc-500">
              Large clips are compressed to a 720p / 540p-style proxy in your browser, then uploaded for preview and
              AI. Optionally add a full-quality cloud copy below.
            </p>
            {health.status === "checking" ? (
              <p className="mt-3 text-[11px] text-zinc-600">Checking connection…</p>
            ) : health.status === "ok" ? (
              <p className="mt-3 text-[11px] text-emerald-200/45">Connected</p>
            ) : health.status === "error" ? (
              <p className="mt-3 text-[11px] text-rose-300/75">{health.message}</p>
            ) : null}
          </div>
          {userId ? (
            <button
              type="button"
              title="Library — recent uploads"
              aria-label="Open library"
              onClick={() => void openMediaLibrary()}
              className="group flex shrink-0 items-center gap-2 rounded-full border border-white/[0.07] bg-zinc-950/40 px-3.5 py-2 text-[11px] font-medium text-zinc-500 shadow-sm transition duration-300 hover:border-white/[0.14] hover:bg-white/[0.04] hover:text-zinc-200"
            >
              <svg
                className="h-4 w-4 text-zinc-500 transition group-hover:text-zinc-300"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <rect x="3" y="4" width="7" height="6" rx="1" />
                <rect x="14" y="4" width="7" height="6" rx="1" />
                <rect x="3" y="13" width="7" height="7" rx="1" />
                <rect x="14" y="13" width="7" height="7" rx="1" />
              </svg>
              <span className="hidden sm:inline">Library</span>
            </button>
          ) : null}
        </header>

        {!authReady ? (
          <p className="text-center text-sm text-zinc-500">Loading session…</p>
        ) : !userId ? (
          <div className="mx-auto max-w-md rounded-2xl border border-amber-400/15 bg-amber-500/[0.06] p-6 text-center text-sm shadow-inner">
            <p className="font-medium text-amber-50/95">Sign in to upload</p>
            <p className="mt-2 text-pretty text-xs leading-relaxed text-amber-100/70">
              Storage is scoped to your account when you&apos;re signed in.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Link href="/login" className="btn-primary px-5 py-2.5 text-sm">
                Log in
              </Link>
              <Link href="/signup" className="btn-secondary px-5 py-2.5 text-sm">
                Sign up
              </Link>
            </div>
          </div>
        ) : null}

        {globalError ? (
          <div
            className="mt-6 flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-400/20 bg-amber-500/[0.06] px-4 py-3 text-left text-sm text-amber-50/95"
            role="status"
          >
            <p className="min-w-0 flex-1 text-pretty leading-relaxed">{globalError}</p>
            <button
              type="button"
              onClick={() => setGlobalError(null)}
              className="shrink-0 rounded-lg border border-white/10 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/10"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {userId ? (
          <div className="mt-6 rounded-2xl border border-cyan-400/15 bg-cyan-950/25 px-4 py-3 text-left text-sm text-cyan-50/90">
            <p className="font-medium text-cyan-100/95">Best for Creatr render</p>
            <p className="mt-1 text-xs leading-relaxed text-cyan-100/75">
              MP4 with H.264 video and AAC audio is the most reliable format for the server render step. For quick tests,
              use clips about 10–60 seconds.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-amber-100/70">
              Large files may be compressed to a browser-encoded WebM proxy for storage. That proxy is fine for preview
              but may not decode in FFmpeg — enable “Also upload full-quality original” when you can, or use “Convert to
              render-safe MP4” on the Preview page after a failed render.
            </p>
          </div>
        ) : null}

        <input
          ref={fileInputRef}
          type="file"
          accept="video/*,.mov,.m4v,.mkv,.webm,.avi"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) enqueueFiles(e.target.files);
            e.target.value = "";
          }}
        />

        <div className="mt-8 space-y-3">
          <label className="mx-auto flex max-w-md cursor-pointer items-start gap-3 rounded-2xl border border-white/[0.08] bg-zinc-950/40 px-4 py-3.5 transition hover:border-white/[0.12]">
            <input
              type="checkbox"
              checked={uploadOriginalToCloud}
              disabled={!userId}
              onChange={(e) => setUploadOriginalToCloud(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-black/50 text-violet-500"
            />
            <span className="min-w-0 text-left">
              <span className="block text-xs font-medium text-zinc-200">Also upload full-quality original</span>
              <span className="mt-1 block text-[11px] leading-relaxed text-zinc-500">
                Off by default: we upload a compressed proxy for preview and AI. Turn this on to also store your
                original on Creatr when it fits your Storage limit ({formatBytes(maxUploadBytes)}) — useful if you plan
                a high-bitrate final render later.
              </span>
            </span>
          </label>
          {pickHint ? (
            <p className="text-center text-xs text-zinc-400">
              Selected: <span className="text-zinc-200">{pickHint}</span>
            </p>
          ) : null}
        </div>

        <button
          type="button"
          disabled={!userId}
          onClick={() => {
            closeMediaLibrary();
            fileInputRef.current?.click();
          }}
          onDragEnter={(e) => {
            e.preventDefault();
            dragDepthRef.current += 1;
            setDragActive(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            dragDepthRef.current -= 1;
            if (dragDepthRef.current <= 0) {
              dragDepthRef.current = 0;
              setDragActive(false);
            }
          }}
          onDrop={onDrop}
          className={`group relative mt-2 w-full overflow-hidden rounded-3xl border px-6 py-16 text-center transition duration-500 md:py-20 ${
            dragActive
              ? "border-violet-400/40 bg-gradient-to-b from-violet-500/[0.14] to-violet-950/20 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]"
              : "border-white/[0.08] bg-gradient-to-b from-white/[0.04] to-transparent hover:border-white/[0.12] hover:from-white/[0.06]"
          } ${!userId ? "cursor-not-allowed opacity-45" : "cursor-pointer"}`}
        >
          <div
            className={`pointer-events-none absolute inset-0 opacity-0 transition duration-500 group-hover:opacity-100 ${
              dragActive ? "opacity-100" : ""
            } bg-[radial-gradient(ellipse_at_50%_0%,rgba(139,92,246,0.12),transparent_55%)]`}
          />
          <p className="relative text-[10px] font-semibold uppercase tracking-[0.35em] text-zinc-500">Import</p>
          <p className="relative mt-4 text-xl font-medium tracking-tight text-white md:text-2xl">
            Drop videos here
          </p>
          <p className="relative mx-auto mt-2 max-w-sm text-sm text-zinc-500">or tap anywhere to browse</p>
          <p className="relative mx-auto mt-6 max-w-sm text-xs leading-relaxed text-zinc-600">
            <span className="block">
              Storage limit <span className="text-zinc-400">{formatBytes(maxUploadBytes)}</span> per upload (set{" "}
              <code className="rounded bg-black/40 px-1 py-px text-[10px] text-zinc-400">NEXT_PUBLIC_VIDEO_UPLOAD_MAX_BYTES</code>{" "}
              to match Supabase → Storage → max file size; hosted default is often{" "}
              {formatBytes(DEFAULT_VIDEO_UPLOAD_MAX_BYTES)}).
            </span>
            <span className="mt-2 block">
              Browser handling up to {formatBytes(MAX_SOURCE_BYTES)} · {UPLOAD_CONCURRENCY} parallel uploads
            </span>
          </p>
        </button>

        {userId && queue.length > 0 ? (
          <section className="mt-14 space-y-8">
            <div className="flex flex-col gap-2 border-b border-white/[0.06] pb-5 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="text-[11px] font-medium uppercase tracking-[0.28em] text-zinc-600">This session</h2>
                <p className="mt-1.5 text-xs text-zinc-500">
                  {sessionUploadedCount} of {queue.length} complete · up to {UPLOAD_CONCURRENCY} parallel
                </p>
              </div>
              {librarySelectedCount > 0 ? (
                <p className="text-[11px] text-violet-300/75">
                  {librarySelectedCount} from Library → Prompt
                </p>
              ) : null}
            </div>

            <div className="space-y-8">
              {sessionCards.map((card) => (
                <article
                  key={card.key}
                  className="overflow-hidden rounded-2xl border border-white/[0.06] bg-zinc-950/25 ring-1 ring-inset ring-white/[0.04] transition duration-500 hover:border-white/[0.1]"
                >
                  <div className="grid gap-0 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:items-stretch">
                    <div className="relative aspect-video bg-black/55 md:min-h-[11rem]">
                      {card.previewUrl ? (
                        <video
                          key={card.previewUrl}
                          className="h-full w-full object-cover"
                          src={card.previewUrl}
                          controls
                          preload="metadata"
                        />
                      ) : (
                        <div className="flex h-full min-h-[10rem] flex-col items-center justify-center gap-2 px-4 text-center text-xs text-zinc-500">
                          <span>
                            {card.status === "queued"
                              ? "Queued"
                              : card.status === "compressing"
                                ? `Creating proxy… ${card.compressionProgress ?? card.progress}%`
                                : card.status === "uploading"
                                  ? card.uploadPhase === "original"
                                    ? "Uploading full-quality copy…"
                                    : "Uploading proxy…"
                                  : "Preview unavailable"}
                          </span>
                          {card.previewError ? (
                            <span className="max-w-xs text-[10px] leading-snug text-rose-300/90">{card.previewError}</span>
                          ) : null}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col justify-center border-t border-white/[0.06] p-5 md:border-l md:border-t-0 md:py-7">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-base font-medium tracking-tight text-white" title={card.title}>
                          {card.title}
                        </p>
                        {card.mayNotRender ? (
                          <span className="shrink-0 rounded-full border border-rose-400/35 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rose-100/90">
                            May not render
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-xs text-zinc-500">
                        <span className="text-zinc-400">Original:</span> {formatBytes(card.sourceBytes)}
                        {card.proxySizeBytes != null && card.proxySizeBytes < card.sourceBytes ? (
                          <>
                            {" "}
                            <span className="text-zinc-600">·</span>{" "}
                            <span className="text-zinc-400">Cloud proxy:</span> {formatBytes(card.proxySizeBytes)}
                          </>
                        ) : card.status === "uploaded" && card.proxySizeBytes != null ? (
                          <>
                            {" "}
                            <span className="text-zinc-600">·</span>{" "}
                            <span className="text-zinc-400">Uploaded:</span> {formatBytes(card.proxySizeBytes)}
                          </>
                        ) : null}
                      </p>
                      {card.originalStoragePath ? (
                        <p className="mt-1 text-[11px] text-violet-200/70">
                          Full-quality copy is on Creatr (same clip) for optional high-bitrate export later.
                        </p>
                      ) : null}
                      {card.compressionSummary ? (
                        <p className="mt-1.5 text-[11px] leading-relaxed text-emerald-200/70">{card.compressionSummary}</p>
                      ) : null}
                      {(card.status === "compressing" ||
                        (card.status === "uploading" && card.totalBytes != null)) ? (
                        <p className="mt-3 font-mono text-[11px] text-zinc-500">
                          {card.status === "compressing" ? (
                            <>
                              Encoding proxy… {card.compressionProgress ?? card.progress}% of playback timeline
                            </>
                          ) : (
                            <>
                              {formatBytes(card.uploadedBytes ?? 0)} / {formatBytes(card.totalBytes ?? 0)} ·{" "}
                              {formatMbpsEstimate(card.speedMbps)} · {formatEtaSeconds(card.etaSeconds)}
                              {card.uploadPhase === "original" ? " · full-quality pass" : ""}
                            </>
                          )}
                        </p>
                      ) : null}
                      {card.status === "failed" && card.error ? (
                        <div className="mt-3 space-y-2">
                          <p className="text-xs leading-relaxed text-rose-300/95" role="alert">
                            {card.error}
                          </p>
                          {card.queueId ? (
                            <button
                              type="button"
                              onClick={() => retryUpload(card.queueId!)}
                              className="rounded-lg border border-white/12 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
                            >
                              Retry
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                      <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-black/50">
                        <div
                          className={`h-full rounded-full transition-[width] duration-300 ${
                            (card.status === "uploading" || card.status === "compressing") && card.progress > 0
                              ? "progress-stripes bg-gradient-to-r from-violet-400 to-fuchsia-400"
                              : (card.status === "uploading" || card.status === "compressing") && card.progress === 0
                                ? "bg-violet-500/35"
                                : card.status === "queued"
                                  ? "bg-transparent"
                                  : card.status === "failed"
                                    ? "bg-rose-500/90"
                                    : "bg-gradient-to-r from-zinc-300 to-white"
                          }`}
                          style={{
                            width:
                              card.status === "queued"
                                ? "0%"
                                : card.status === "failed"
                                  ? "100%"
                                  : `${card.progress}%`,
                          }}
                        />
                      </div>
                      <p className="mt-2.5 text-[10px] font-medium uppercase tracking-[0.2em] text-zinc-600">
                        {card.status === "queued" && "Waiting"}
                        {card.status === "compressing" && `Compress · ${card.compressionProgress ?? card.progress}%`}
                        {card.status === "uploading" && `${card.progress}%`}
                        {card.status === "uploaded" && "Complete"}
                        {card.status === "failed" && "Failed"}
                      </p>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ) : userId ? (
          <p className="mt-14 text-center text-sm text-zinc-600">Your uploads will appear here.</p>
        ) : null}

        <div className="mt-16 flex flex-col items-stretch gap-4 border-t border-white/[0.06] pt-10 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-3">
            <Link
              href="/dashboard"
              className="btn-secondary min-w-[9.5rem] px-5 py-2.5 text-center text-sm font-medium"
            >
              Dashboard
            </Link>
            <button
              type="button"
              onClick={goToPrompt}
              className="btn-primary min-w-[9.5rem] px-5 py-2.5 text-center text-sm font-medium"
            >
              Continue
            </button>
          </div>
          {(sessionUploadedCount > 0 || librarySelectedCount > 0) && (
            <p className="text-center text-[11px] text-zinc-600 sm:text-right">
              {sessionUploadedCount > 0 ? (
                <span>
                  {sessionUploadedCount} in session
                  {librarySelectedCount > 0 ? " · " : ""}
                </span>
              ) : null}
              {librarySelectedCount > 0 ? <span>{librarySelectedCount} from Library</span> : null}
            </p>
          )}
        </div>
      </div>

      {mediaLibraryOpen && userId ? (
        <div className="fixed inset-0 z-[60] flex justify-end">
          <button
            type="button"
            className={`absolute inset-0 bg-black/75 transition-opacity duration-300 ${
              libraryDrawerEntered ? "opacity-100" : "opacity-0"
            }`}
            aria-label="Close library"
            onClick={() => requestCloseMediaLibraryDrawer()}
          />
          <aside
            id="library-drawer"
            role="dialog"
            aria-modal={true}
            aria-labelledby="library-drawer-title"
            onTransitionEnd={onLibraryDrawerTransitionEnd}
            className={`relative z-[61] flex h-full w-full max-w-md flex-col border-l border-white/[0.08] bg-zinc-950/95 shadow-[-24px_0_80px_-20px_rgba(0,0,0,0.85)] backdrop-blur-xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              libraryDrawerEntered ? "translate-x-0" : "translate-x-full"
            }`}
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
              <div>
                <h2 id="library-drawer-title" className="text-sm font-semibold tracking-tight text-white">
                  Library
                </h2>
                <p className="mt-0.5 text-[11px] text-zinc-500">Recent uploads · select for Prompt</p>
              </div>
              <button
                type="button"
                onClick={() => requestCloseMediaLibraryDrawer()}
                className="rounded-full p-2 text-zinc-500 transition hover:bg-white/[0.06] hover:text-zinc-200"
                aria-label="Close"
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                  <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
                </svg>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.05] px-5 py-3">
              <button
                type="button"
                disabled={libraryLoading}
                onClick={() => void reloadMediaLibrary()}
                className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:border-white/18 hover:bg-white/[0.07] disabled:opacity-50"
              >
                {libraryLoading ? "Refreshing…" : "Refresh"}
              </button>
              <button
                type="button"
                disabled={
                  libraryLoading || deleteAllBusy || libraryPathsDeletableAll.length === 0 || libraryCards.length === 0
                }
                onClick={() => {
                  setLibraryDeleteError(null);
                  setDeleteAllConfirmOpen(true);
                }}
                className="rounded-lg border border-rose-500/20 bg-rose-950/20 px-3 py-1.5 text-[11px] font-medium text-rose-200/90 transition hover:border-rose-400/35 hover:bg-rose-950/35 disabled:opacity-40"
              >
                Delete all
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {libraryLoading && libraryCards.length === 0 && !listError ? (
                <p className="py-12 text-center text-sm text-zinc-500">Loading…</p>
              ) : null}
              {listError ? (
                <div
                  className="rounded-xl border border-rose-500/25 bg-rose-950/35 p-4 text-sm text-rose-100"
                  role="alert"
                >
                  <p className="font-medium text-rose-50">Could not load files</p>
                  <p className="mt-2 text-xs leading-relaxed text-rose-100/90">{listError}</p>
                </div>
              ) : null}
              {libraryDeleteError ? (
                <div className="mt-3 rounded-lg border border-rose-500/20 bg-rose-950/25 px-3 py-2 text-xs text-rose-100/95" role="alert">
                  {libraryDeleteError}
                </div>
              ) : null}

              <div className="mt-4 grid gap-5 pb-8 sm:grid-cols-2">
                {libraryCards.length === 0 && !libraryLoading && !listError ? (
                  <p className="col-span-full rounded-xl border border-dashed border-white/[0.08] py-12 text-center text-sm text-zinc-500">
                    Nothing here yet — or clips match your current session queue.
                  </p>
                ) : (
                  libraryCards.map((card) => {
                    const libSelected = card.storagePath && selectedLibraryPaths.includes(card.storagePath);
                    const checkboxId = card.storagePath
                      ? `lib-sel-${encodeURIComponent(card.storagePath).replace(/%/g, "")}`
                      : undefined;
                    return (
                      <article
                        key={card.key}
                        className={`flex flex-col overflow-hidden rounded-xl border bg-gradient-to-b from-white/[0.06] to-transparent transition duration-300 ${
                          libSelected ? "border-violet-400/40 ring-1 ring-violet-400/20" : "border-white/[0.08]"
                        }`}
                      >
                        {card.storagePath && checkboxId ? (
                          <label
                            htmlFor={checkboxId}
                            className="flex cursor-pointer items-center gap-2 border-b border-white/[0.06] bg-black/30 px-3 py-2.5"
                          >
                            <input
                              id={checkboxId}
                              type="checkbox"
                              checked={!!libSelected}
                              onChange={() => toggleLibrarySelection(card.storagePath!)}
                              className="h-3.5 w-3.5 shrink-0 rounded border-white/20 bg-black/50 text-violet-500"
                            />
                            <span className="text-[11px] text-zinc-300">Use with Prompt</span>
                          </label>
                        ) : null}
                        <div className="relative aspect-video bg-black/50">
                          {card.previewUrl ? (
                            <video
                              key={card.previewUrl}
                              className="h-full w-full object-cover"
                              src={card.previewUrl}
                              controls
                              preload="metadata"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center px-2 text-center text-[11px] text-zinc-500">
                              Preview unavailable
                            </div>
                          )}
                        </div>
                        <p className="truncate px-3 pt-3 text-sm font-medium text-white" title={card.title}>
                          {card.title}
                        </p>
                        {card.storagePath && userId && isOwnStoragePath(card.storagePath, userId) ? (
                          <div className="mt-auto flex justify-end px-3 pb-3 pt-2">
                            <button
                              type="button"
                              onClick={() => openLibraryDeleteConfirm(card.storagePath!, card.title)}
                              className="text-[11px] font-medium text-zinc-500 transition hover:text-rose-300/90"
                            >
                              Delete
                            </button>
                          </div>
                        ) : null}
                      </article>
                    );
                  })
                )}
              </div>
            </div>
          </aside>
        </div>
      ) : null}

      {deleteAllConfirmOpen ? (
        <div className="fixed inset-0 z-[85] flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
            aria-label="Cancel"
            onClick={() => {
              if (!deleteAllBusy) setDeleteAllConfirmOpen(false);
            }}
            disabled={deleteAllBusy}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="del-all-title"
            className="relative z-10 w-full max-w-sm rounded-2xl border border-white/[0.1] bg-zinc-950 p-5 shadow-2xl ring-1 ring-inset ring-white/[0.06]"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="del-all-title" className="text-sm font-semibold tracking-tight text-zinc-100">
              Delete all in Library?
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              Permanently removes {libraryPathsDeletableAll.length} file
              {libraryPathsDeletableAll.length === 1 ? "" : "s"} from your Storage folder. This cannot be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!deleteAllBusy) setDeleteAllConfirmOpen(false);
                }}
                disabled={deleteAllBusy}
                className="rounded-lg border border-white/12 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.04] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDeleteAllLibrary()}
                disabled={deleteAllBusy || libraryPathsDeletableAll.length === 0}
                className="rounded-lg border border-rose-500/35 bg-rose-950/50 px-3 py-1.5 text-xs font-medium text-rose-100 transition hover:bg-rose-900/40 disabled:opacity-50"
              >
                {deleteAllBusy ? "Deleting…" : "Delete all"}
              </button>
            </div>
          </div>
        </div>
      ) : null}


      {deleteConfirm ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/55 backdrop-blur-[1px]"
            aria-label="Cancel delete"
            onClick={cancelLibraryDelete}
            disabled={deleteBusy}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="lib-delete-title"
            className="relative z-10 w-full max-w-sm rounded-2xl border border-white/[0.1] bg-zinc-950/98 p-5 shadow-2xl ring-1 ring-inset ring-white/[0.06]"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="lib-delete-title" className="text-sm font-semibold tracking-tight text-zinc-100">
              Delete from Storage?
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              This removes the file from your library permanently. It cannot be undone.
            </p>
            <p className="mt-3 truncate text-xs font-medium text-zinc-200" title={deleteConfirm.title}>
              {deleteConfirm.title}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={cancelLibraryDelete}
                disabled={deleteBusy}
                className="rounded-lg border border-white/12 bg-transparent px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-white/20 hover:bg-white/[0.04] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmLibraryDelete()}
                disabled={deleteBusy}
                className="rounded-lg border border-rose-500/35 bg-rose-950/50 px-3 py-1.5 text-xs font-medium text-rose-100 transition hover:border-rose-400/50 hover:bg-rose-900/40 disabled:opacity-50"
              >
                {deleteBusy ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
