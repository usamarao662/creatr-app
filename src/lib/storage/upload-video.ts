import type { SupabaseClient } from "@supabase/supabase-js";

import { VIDEO_BUCKET } from "./constants";
import { humanizeStorageError } from "./upload-limits";
import { buildUserVideoObjectPath } from "./video-paths";

export type UploadVideoResult =
  | { ok: true; path: string }
  | { ok: false; message: string; details?: string };

export type UploadVideoFailure = Extract<UploadVideoResult, { ok: false }>;

/** Real XHR upload progress (bytes + percent). No simulated values. */
export type UploadVideoProgressDetail = {
  loaded: number;
  total: number;
  percent: number;
};

export type UploadVideoProgress = (detail: UploadVideoProgressDetail) => void;

function formatStorageFailure(prefix: string, err: { message?: string; statusCode?: string | number } | null): UploadVideoFailure {
  if (!err || typeof err.message !== "string" || !err.message) {
    return { ok: false, message: humanizeStorageError(`${prefix} Unknown error.`) };
  }
  const sc = err.statusCode != null ? String(err.statusCode) : undefined;
  const details = sc ? `statusCode=${sc}` : undefined;
  return { ok: false, message: humanizeStorageError(`${prefix} ${err.message}`), details };
}

/**
 * PUT upload to a signed Storage URL with XMLHttpRequest so we get upload progress.
 * Matches the FormData shape used by `@supabase/storage-js` for Blob uploads.
 */
function uploadBlobToSignedUrl(
  signedUrl: string,
  file: File,
  options: {
    cacheControl: string;
    upsert: boolean;
    onProgress: UploadVideoProgress;
  },
): Promise<void> {
  const body = new FormData();
  body.append("cacheControl", options.cacheControl);
  body.append("", file);

  const emit = (loaded: number, total: number) => {
    const t = total > 0 ? total : file.size;
    const l = Math.min(loaded, t > 0 ? t : loaded);
    const denom = t > 0 ? t : 1;
    options.onProgress({
      loaded: l,
      total: t > 0 ? t : l,
      percent: Math.min(100, Math.round((l / denom) * 100)),
    });
  };

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl);
    xhr.setRequestHeader("x-upsert", String(options.upsert));

    xhr.upload.onprogress = (ev) => {
      const total = ev.lengthComputable && ev.total > 0 ? ev.total : file.size;
      if (total > 0) {
        emit(ev.loaded, total);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const t = file.size > 0 ? file.size : 1;
        emit(t, t);
        resolve();
        return;
      }
      let msg = `Upload failed (${xhr.status})`;
      try {
        const parsed = JSON.parse(xhr.responseText) as { message?: string; error?: string };
        if (typeof parsed.message === "string") msg = parsed.message;
        else if (typeof parsed.error === "string") msg = parsed.error;
      } catch {
        if (xhr.responseText) msg = xhr.responseText.slice(0, 200);
      }
      reject(new Error(humanizeStorageError(msg)));
    };

    xhr.onerror = () => reject(new Error("Network error during upload."));
    xhr.onabort = () => reject(new Error("Upload cancelled."));
    xhr.send(body);
  });
}

/**
 * Uploads a video file to the `videos` bucket for the signed-in user.
 * Call from the browser with `createClient()` from `@/lib/supabase/client`,
 * or from the server with a user-scoped client after auth.
 *
 * Requires Storage RLS policies (see `supabase/migrations`).
 */
export async function uploadUserVideo(
  supabase: SupabaseClient,
  file: File,
  userId: string,
): Promise<UploadVideoResult> {
  const path = buildUserVideoObjectPath(userId, file.name);

  const { error } = await supabase.storage.from(VIDEO_BUCKET).upload(path, file, {
    cacheControl: "3600",
    upsert: false,
    contentType: file.type || "video/mp4",
  });

  if (error) {
    return { ok: false, message: humanizeStorageError(error.message) };
  }

  return { ok: true, path };
}

/**
 * Same as {@link uploadUserVideo} but reports 0–100% progress via signed URL + XHR.
 */
export async function uploadUserVideoWithProgress(
  supabase: SupabaseClient,
  file: File,
  userId: string,
  onProgress: UploadVideoProgress,
): Promise<UploadVideoResult> {
  const path = buildUserVideoObjectPath(userId, file.name);
  const upsert = false;

  // One signed upload URL per file; PUT body uses XHR for byte-accurate progress.
  console.log("[Creatr upload] userId:", userId);
  console.log("[Creatr upload] bucket:", VIDEO_BUCKET);
  console.log("[Creatr upload] object path (relative to bucket):", path);

  const { data: signed, error: signError } = await supabase.storage
    .from(VIDEO_BUCKET)
    .createSignedUploadUrl(path, { upsert });

  if (signError || !signed) {
    const fail = formatStorageFailure("createSignedUploadUrl:", signError);
    console.error("[Creatr upload] error (signed URL):", fail.message, fail.details ?? "");
    return fail;
  }

  try {
    await uploadBlobToSignedUrl(signed.signedUrl, file, {
      cacheControl: "3600",
      upsert,
      onProgress,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Upload failed.";
    console.error("[Creatr upload] error (XHR):", msg);
    return { ok: false, message: humanizeStorageError(msg) };
  }

  console.log("[Creatr upload] success — object path:", path);
  return { ok: true, path };
}
