/**
 * Object paths inside the `videos` bucket.
 * RLS policies require: `{userId}/{timestamp}-{filename}` (first segment = JWT `sub` / auth user id).
 * Keep this shape so uploads stay scoped per user.
 */
export function buildUserVideoObjectPath(userId: string, originalFileName: string) {
  const safeName = originalFileName.replace(/[^\w.\-]+/g, "_");
  const stamp = Date.now();
  return `${userId}/${stamp}-${safeName}`;
}
