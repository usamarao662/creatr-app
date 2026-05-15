import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getSupabasePublicEnv } from "@/lib/supabase/env";

/**
 * OAuth / magic-link callback: exchanges `code` for a session and sets auth cookies.
 * Configure in Supabase → Authentication → URL Configuration:
 * - Redirect URLs: http://127.0.0.1:3000/auth/callback and http://localhost:3000/auth/callback (plus production).
 */
export async function GET(request: NextRequest) {
  const env = getSupabasePublicEnv();
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/dashboard";

  const oauthError = searchParams.get("error");
  const oauthDescription = searchParams.get("error_description");
  if (oauthError || oauthDescription) {
    const msg = oauthDescription || oauthError || "oauth";
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(msg)}`);
  }

  if (!env) {
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent("Missing Supabase configuration.")}`);
  }

  if (code) {
    const redirectUrl = new URL(next, origin).toString();
    const response = NextResponse.redirect(redirectUrl);

    const supabase = createServerClient(env.url, env.anonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    });

    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      return response;
    }

    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent(error.message || "Could not complete sign-in.")}`,
    );
  }

  return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent("Missing authorization code.")}`);
}
