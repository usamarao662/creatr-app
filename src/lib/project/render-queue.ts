import type { SupabaseClient } from "@supabase/supabase-js";

import type { ProjectBrief } from "./brief";
import { normalizeProjectBrief } from "./brief-normalize";

/** Persisted on `projects.render_status`. */
export type ProjectRenderStatus =
  | "idle"
  | "queued"
  | "preparing"
  | "converting"
  | "captioning"
  | "uploading"
  | "rendering"
  | "completed"
  | "failed";

export type ProjectRenderSnapshot = {
  status: ProjectRenderStatus;
  progress: number;
  error: string | null;
  outputPath: string | null;
  detail: string | null;
  updatedAt: string | null;
};

export const PROJECT_RENDER_SELECT =
  "render_status, render_progress, render_error, render_output_path, render_detail, updated_at" as const;

const ACTIVE_STATUSES = new Set<ProjectRenderStatus>([
  "queued",
  "preparing",
  "converting",
  "captioning",
  "uploading",
  "rendering",
]);

export function isActiveRenderStatus(status: ProjectRenderStatus): boolean {
  return ACTIVE_STATUSES.has(status);
}

export function renderStatusLabel(status: ProjectRenderStatus): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "preparing":
      return "Preparing";
    case "converting":
      return "Converting";
    case "captioning":
      return "Captioning";
    case "uploading":
      return "Uploading";
    case "rendering":
      return "Rendering…";
    case "completed":
      return "Completed";
    case "failed":
      return "Render failed";
    default:
      return "";
  }
}

/** Map FFmpeg / pipeline stage ids to persisted status + progress band. */
export function mapPipelineStageToRender(
  stage: string,
): { status: ProjectRenderStatus; progress: number } {
  const s = stage.trim().toLowerCase();
  if (s === "complete" || s === "done") return { status: "completed", progress: 100 };
  if (s === "uploading_export" || s === "uploading") return { status: "uploading", progress: 88 };
  if (s === "adding_captions" || s === "applying_captions") return { status: "captioning", progress: 72 };
  if (s === "converting_mp4") return { status: "converting", progress: 48 };
  if (
    s === "preparing_video" ||
    s === "preparing_clips" ||
    s === "trimming" ||
    s === "applying_transitions"
  ) {
    return { status: "preparing", progress: 22 };
  }
  if (s === "exporting") return { status: "rendering", progress: 80 };
  return { status: "rendering", progress: 60 };
}

type RenderRowPatch = {
  render_status: ProjectRenderStatus;
  render_progress: number;
  render_error?: string | null;
  render_output_path?: string | null;
  render_detail?: string | null;
  brief?: ProjectBrief;
};

async function patchRenderFields(
  supabase: SupabaseClient,
  projectId: string,
  patch: RenderRowPatch,
): Promise<void> {
  const { error } = await supabase.from("projects").update(patch).eq("id", projectId);
  if (error) console.warn("[render-queue] update failed", { projectId, message: error.message });
}

export async function setProjectRenderQueued(
  supabase: SupabaseClient,
  projectId: string,
  detail?: string,
): Promise<void> {
  await patchRenderFields(supabase, projectId, {
    render_status: "queued",
    render_progress: 2,
    render_error: null,
    render_output_path: null,
    render_detail: detail ?? "Queued",
  });
}

export async function setProjectRenderFromPipelineStage(
  supabase: SupabaseClient,
  projectId: string,
  stage: string,
  detail?: string,
): Promise<void> {
  const { status, progress } = mapPipelineStageToRender(stage);
  await patchRenderFields(supabase, projectId, {
    render_status: status,
    render_progress: progress,
    render_detail: detail ?? null,
  });
}

export async function setProjectRenderCompleted(
  supabase: SupabaseClient,
  projectId: string,
  outputPath: string,
  briefPatch?: Partial<ProjectBrief>,
): Promise<void> {
  const body: RenderRowPatch = {
    render_status: "completed",
    render_progress: 100,
    render_error: null,
    render_output_path: outputPath,
    render_detail: "Export complete",
  };
  if (briefPatch) {
    const { row } = await fetchProjectRenderRow(supabase, projectId);
    const existing = normalizeProjectBrief(row?.brief);
    body.brief = {
      ...(existing ?? { id: projectId, createdAt: new Date().toISOString() }),
      ...briefPatch,
      id: projectId,
    } as ProjectBrief;
  }
  await patchRenderFields(supabase, projectId, body);
}

export async function setProjectRenderFailed(
  supabase: SupabaseClient,
  projectId: string,
  message: string,
): Promise<void> {
  await patchRenderFields(supabase, projectId, {
    render_status: "failed",
    render_progress: 0,
    render_error: message.slice(0, 2000),
    render_detail: null,
  });
}

export async function clearProjectRenderState(
  supabase: SupabaseClient,
  projectId: string,
): Promise<void> {
  await patchRenderFields(supabase, projectId, {
    render_status: "idle",
    render_progress: 0,
    render_error: null,
    render_output_path: null,
    render_detail: null,
  });
}

type RenderRow = {
  render_status: string | null;
  render_progress: number | null;
  render_error: string | null;
  render_output_path: string | null;
  render_detail: string | null;
  updated_at: string | null;
  brief?: unknown;
};

function coerceStatus(raw: string | null | undefined): ProjectRenderStatus {
  const v = (raw ?? "idle").trim().toLowerCase();
  if (
    v === "queued" ||
    v === "preparing" ||
    v === "converting" ||
    v === "captioning" ||
    v === "uploading" ||
    v === "rendering" ||
    v === "completed" ||
    v === "failed"
  ) {
    return v;
  }
  return "idle";
}

export function rowToRenderSnapshot(row: RenderRow | null | undefined): ProjectRenderSnapshot {
  if (!row) {
    return {
      status: "idle",
      progress: 0,
      error: null,
      outputPath: null,
      detail: null,
      updatedAt: null,
    };
  }
  return {
    status: coerceStatus(row.render_status),
    progress: Math.min(100, Math.max(0, row.render_progress ?? 0)),
    error: row.render_error,
    outputPath: row.render_output_path,
    detail: row.render_detail,
    updatedAt: row.updated_at,
  };
}

export async function fetchProjectRenderRow(
  supabase: SupabaseClient,
  projectId: string,
): Promise<{ row: (RenderRow & { brief?: unknown }) | null; error: string | null }> {
  const { data, error } = await supabase
    .from("projects")
    .select(`id, brief, ${PROJECT_RENDER_SELECT}`)
    .eq("id", projectId)
    .maybeSingle();

  if (error) return { row: null, error: error.message };
  return { row: data as RenderRow | null, error: null };
}

export async function fetchProjectRenderSnapshot(
  supabase: SupabaseClient,
  projectId: string,
): Promise<{ snapshot: ProjectRenderSnapshot; error: string | null }> {
  const { row, error } = await fetchProjectRenderRow(supabase, projectId);
  if (error) return { snapshot: rowToRenderSnapshot(null), error };
  return { snapshot: rowToRenderSnapshot(row), error: null };
}

/** Wrap pipeline onProgress to mirror status into Supabase (fire-and-forget). */
export function bindProjectRenderProgress(
  supabase: SupabaseClient,
  projectId: string | null | undefined,
  onProgress: (p: { stage: string; detail?: string }) => void,
): (p: { stage: string; detail?: string }) => void {
  if (!projectId) return onProgress;
  return (p) => {
    onProgress(p);
    void setProjectRenderFromPipelineStage(supabase, projectId, p.stage, p.detail);
  };
}
