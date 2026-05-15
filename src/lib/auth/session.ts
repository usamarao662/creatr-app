import { createClient } from "@/lib/supabase/server";

/**
 * Returns the current user from the validated JWT (server-side).
 * Prefer this over `getSession()` in Server Components and Route Handlers.
 */
export async function getUser() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error) {
    return null;
  }

  return user;
}

/**
 * Returns the current session (includes tokens). Use sparingly on the server;
 * `getUser()` is usually enough and is more secure for authorization checks.
 */
export async function getSession() {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  return session;
}
