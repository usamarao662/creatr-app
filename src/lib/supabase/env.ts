/**
 * Reads Supabase public environment variables.
 * These are safe to expose to the browser (anon key + project URL).
 */
export type SupabasePublicEnv = {
  url: string;
  anonKey: string;
};

/**
 * Supabase clients expect the project root (https://xxx.supabase.co), not PostgREST (/rest/v1).
 */
export function normalizeSupabaseUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, "");
  u = u.replace(/\/rest\/v1\/?$/i, "");
  return u.replace(/\/+$/, "");
}

export function getSupabasePublicEnv(): SupabasePublicEnv | null {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  if (!rawUrl || !anonKey) {
    return null;
  }

  return { url: normalizeSupabaseUrl(rawUrl), anonKey };
}
