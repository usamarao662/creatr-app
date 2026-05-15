import { NextResponse } from "next/server";

import { isActiveRenderStatus, renderStatusLabel, rowToRenderSnapshot } from "@/lib/project/render-queue";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_req: Request, context: RouteContext) {
  const { id: projectId } = await context.params;
  if (!projectId?.trim()) {
    return NextResponse.json({ ok: false, error: "Missing project id." }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ ok: false, error: "Sign in required." }, { status: 401 });
  }

  const { data: row, error } = await supabase
    .from("projects")
    .select("id, user_id, render_status, render_progress, render_error, render_output_path, render_detail, updated_at")
    .eq("id", projectId)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  if (!row || row.user_id !== user.id) {
    return NextResponse.json({ ok: false, error: "Project not found." }, { status: 404 });
  }

  const snapshot = rowToRenderSnapshot(row);
  return NextResponse.json({
    ok: true,
    projectId,
    ...snapshot,
    label: renderStatusLabel(snapshot.status),
    active: isActiveRenderStatus(snapshot.status),
  });
}
