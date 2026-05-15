import type { SupabaseClient } from "@supabase/supabase-js";

import { VIDEO_BUCKET } from "@/lib/storage/constants";

export type ListUserVideosResult = {
  paths: string[];
  error: string | null;
};

/**
 * Lists object keys under `{userId}/` in the `videos` bucket (same layout as uploads).
 */
export async function listUserVideoPaths(
  supabase: SupabaseClient,
  userId: string,
  options?: { limit?: number },
): Promise<ListUserVideosResult> {
  const limit = options?.limit ?? 100;
  const { data, error } = await supabase.storage.from(VIDEO_BUCKET).list(userId, {
    limit,
    sortBy: { column: "created_at", order: "desc" },
  });
  if (error) return { paths: [], error: error.message };
  const rows = (data ?? []).filter((row) => row.name && row.id != null);
  const paths = rows.map((row) => `${userId}/${row.name}`);
  return { paths, error: null };
}
