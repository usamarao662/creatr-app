/**
 * Object paths inside the `rendered-videos` bucket.
 * First path segment must equal the authenticated user id (RLS).
 */
export function buildUserRenderObjectPath(userId: string, suffix = "timeline"): string {
  const stamp = Date.now();
  return `${userId}/renders/${stamp}-${suffix}.mp4`;
}
