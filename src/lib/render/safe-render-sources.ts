import type { ProjectBrief } from "@/lib/project/brief";

export type SafeRenderSourceRole = "converted" | "original" | "proxy";

export type SafeRenderSourceAttempt = {
  path: string;
  role: SafeRenderSourceRole;
  label: string;
};

export type SafeRenderSourcePlan = {
  proxyKey: string;
  convertedPath: string | null;
  originalPath: string | null;
  /** Paths to try in order (converted → original MP4 → non-WebM proxy → WebM last resort). */
  attemptPaths: SafeRenderSourceAttempt[];
  clientProxyPathHint?: string;
};

export function isSafeUserStoragePath(objectPath: string, userId: string): boolean {
  if (!objectPath || objectPath.includes("..") || objectPath.includes("\\") || objectPath.startsWith("/")) {
    return false;
  }
  const parts = objectPath.split("/").filter(Boolean);
  if (parts.length < 2) return false;
  return parts[0] === userId;
}

export function isWebmStoragePath(objectPath: string): boolean {
  return /\.webm$/i.test(objectPath);
}

/**
 * Resolve Safe Render download order from a project brief.
 * Prefers render-safe converted MP4, then full-quality original, then proxy (WebM last).
 */
export function resolveSafeRenderSourcePlan(brief: ProjectBrief, userId: string): SafeRenderSourcePlan | null {
  const proxyKey = brief.videoStoragePaths[0]?.trim() ?? "";
  if (!proxyKey || !isSafeUserStoragePath(proxyKey, userId)) return null;

  const convertedRaw = brief.videoRenderConvertedPath?.trim() ?? "";
  const convertedPath =
    convertedRaw && isSafeUserStoragePath(convertedRaw, userId) ? convertedRaw : null;

  const originalRaw = brief.videoOriginalByProxyPath?.[proxyKey]?.trim() ?? "";
  const originalPath =
    originalRaw && originalRaw !== proxyKey && isSafeUserStoragePath(originalRaw, userId)
      ? originalRaw
      : null;

  const attemptPaths: SafeRenderSourceAttempt[] = [];
  const seen = new Set<string>();

  const push = (path: string, role: SafeRenderSourceRole, label: string) => {
    if (!path || seen.has(path) || !isSafeUserStoragePath(path, userId)) return;
    seen.add(path);
    attemptPaths.push({ path, role, label });
  };

  if (convertedPath) {
    push(convertedPath, "converted", "videoRenderConvertedPath");
  }
  if (originalPath) {
    push(originalPath, "original", "videoOriginalByProxyPath");
  }
  if (!isWebmStoragePath(proxyKey)) {
    push(proxyKey, "proxy", "videoStoragePaths[0]");
  } else if (attemptPaths.length === 0) {
    push(proxyKey, "proxy", "videoStoragePaths[0] (WebM last resort)");
  }

  const first = attemptPaths[0]?.path;
  const clientProxyPathHint =
    proxyKey && proxyKey !== first && isSafeUserStoragePath(proxyKey, userId) ? proxyKey : undefined;

  return {
    proxyKey,
    convertedPath,
    originalPath,
    attemptPaths,
    clientProxyPathHint,
  };
}

/** Build attempt order from Preview `/api/render/timeline` body fields. */
export function buildSafeAttemptPathsFromRenderBody(params: {
  storagePath: string;
  fallbackStoragePath: string;
  clientProxyPathHint?: string;
  userId: string;
}): SafeRenderSourceAttempt[] {
  const { storagePath, fallbackStoragePath, clientProxyPathHint, userId } = params;
  const attemptPaths: SafeRenderSourceAttempt[] = [];
  const seen = new Set<string>();

  const push = (path: string, role: SafeRenderSourceRole, label: string) => {
    if (!path || seen.has(path) || !isSafeUserStoragePath(path, userId)) return;
    seen.add(path);
    attemptPaths.push({ path, role, label });
  };

  const hintDiffers = Boolean(
    clientProxyPathHint && clientProxyPathHint !== storagePath && isSafeUserStoragePath(clientProxyPathHint, userId),
  );

  if (hintDiffers) {
    push(storagePath, "converted", "storagePath (render-safe / primary)");
    if (fallbackStoragePath) {
      push(fallbackStoragePath, "original", "fallbackStoragePath");
    }
    if (clientProxyPathHint && isWebmStoragePath(clientProxyPathHint)) {
      push(clientProxyPathHint, "proxy", "clientProxyPathHint (WebM last resort)");
    }
  } else {
    if (!isWebmStoragePath(storagePath)) {
      push(storagePath, "proxy", "storagePath");
    }
    if (fallbackStoragePath) {
      push(fallbackStoragePath, "original", "fallbackStoragePath");
    }
    if (isWebmStoragePath(storagePath)) {
      push(storagePath, "proxy", "storagePath (WebM last resort)");
    }
  }

  return attemptPaths;
}

/** Legacy single primary + fallback (Preview API body). */
export function resolveSafeRenderPrimaryFallback(plan: SafeRenderSourcePlan): {
  primaryStoragePath: string;
  fallbackStoragePath: string;
  clientProxyPathHint?: string;
} {
  const primaryStoragePath = plan.attemptPaths[0]?.path ?? plan.proxyKey;
  const fallbackStoragePath =
    plan.attemptPaths.find((a) => a.path !== primaryStoragePath)?.path ?? "";
  return {
    primaryStoragePath,
    fallbackStoragePath,
    clientProxyPathHint: plan.clientProxyPathHint,
  };
}
