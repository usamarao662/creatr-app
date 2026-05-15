import { NextResponse } from "next/server";

import { getSupabasePublicEnv } from "@/lib/supabase/env";

/**
 * Lightweight connectivity check: env present + project REST reachable with anon key.
 * Does not upload; safe to call from the browser.
 */
export async function GET() {
  const env = getSupabasePublicEnv();
  if (!env) {
    return NextResponse.json(
      {
        ok: false,
        message:
          "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY. Copy .env.example to .env.local.",
      },
      { status: 503 },
    );
  }

  let host = "unknown";
  try {
    host = new URL(env.url).hostname;
  } catch {
    return NextResponse.json({ ok: false, message: "NEXT_PUBLIC_SUPABASE_URL is not a valid URL." }, { status: 400 });
  }

  try {
    const res = await fetch(`${env.url}/rest/v1/`, {
      headers: {
        apikey: env.anonKey,
        Authorization: `Bearer ${env.anonKey}`,
      },
    });

    return NextResponse.json({
      ok: res.ok,
      status: res.status,
      projectHost: host,
      message: res.ok ? "Supabase REST reachable." : `REST returned HTTP ${res.status}.`,
    });
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        projectHost: host,
        message: e instanceof Error ? e.message : "Network error reaching Supabase.",
      },
      { status: 502 },
    );
  }
}
