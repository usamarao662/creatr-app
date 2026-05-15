/** Storage bucket for user video uploads (must match Supabase bucket id). */
export const VIDEO_BUCKET = "videos" as const;

/** Server-rendered exports (FFmpeg); same per-user path prefix as uploads. */
export const RENDERED_VIDEOS_BUCKET = "rendered-videos" as const;
