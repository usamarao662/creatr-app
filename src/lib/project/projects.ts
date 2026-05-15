import type { SupabaseClient } from "@supabase/supabase-js";

import type { ProjectBrief } from "./brief";
import { normalizeProjectBrief } from "./brief-normalize";
import {
  isActiveRenderStatus,
  PROJECT_RENDER_SELECT,
  renderStatusLabel,
  type ProjectRenderStatus,
} from "./render-queue";

export type ProjectRow = {
  id: string;
  user_id: string;
  title: string;
  thumbnail_storage_path: string | null;
  brief: unknown;
  created_at: string;
  updated_at: string;
  render_status?: string | null;
  render_progress?: number | null;
  render_error?: string | null;
  render_output_path?: string | null;
  render_detail?: string | null;
};

export type ProjectListItem = {
  id: string;
  title: string;
  thumbnailStoragePath: string | null;
  updatedAt: string;
  createdAt: string;
  clipCount: number;
  statusLabel: string;
  renderStatus: ProjectRenderStatus;
  renderProgress: number;
  renderActive: boolean;
};

const DEFAULT_TITLE = "Untitled project";

export function deriveProjectTitle(brief: ProjectBrief | null, fallback = DEFAULT_TITLE): string {
  const prompt = brief?.editingPrompt?.trim();
  if (prompt) {
    const oneLine = prompt.replace(/\s+/g, " ").slice(0, 56);
    return oneLine.length < prompt.length ? `${oneLine}…` : oneLine;
  }
  return fallback;
}

function coerceRenderStatus(raw: string | null | undefined): ProjectRenderStatus {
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

export function deriveProjectStatus(
  brief: ProjectBrief | null,
  renderStatus: ProjectRenderStatus = "idle",
): string {
  if (isActiveRenderStatus(renderStatus)) return renderStatusLabel(renderStatus);
  if (renderStatus === "failed") return "Render failed";
  if (renderStatus === "completed") return "Export ready";
  if (!brief) return "Draft";
  if (brief.lastRenderStoragePath) return "Export ready";
  if (brief.aiEditTimelinePlan) return "Timeline ready";
  if (brief.aiDirectorPlan) return "Director plan";
  if (brief.videoAnalysis) return "Analyzed";
  if (brief.transcript) return "Transcribed";
  if (brief.editingPrompt?.trim() && (brief.videoStoragePaths?.length ?? 0) > 0) return "Brief set";
  if ((brief.videoStoragePaths?.length ?? 0) > 0) return "Clips linked";
  return "Draft";
}

export function deriveThumbnailPath(brief: ProjectBrief | null): string | null {
  const first = brief?.videoStoragePaths?.[0];
  return typeof first === "string" && first.length > 0 ? first : null;
}

export function rowToListItem(row: ProjectRow): ProjectListItem {
  const brief = normalizeProjectBrief(row.brief);
  const renderStatus = coerceRenderStatus(row.render_status);
  return {
    id: row.id,
    title: row.title?.trim() || deriveProjectTitle(brief),
    thumbnailStoragePath: row.thumbnail_storage_path,
    updatedAt: row.updated_at,
    createdAt: row.created_at,
    clipCount: brief?.videoStoragePaths?.length ?? 0,
    statusLabel: deriveProjectStatus(brief, renderStatus),
    renderStatus,
    renderProgress: Math.min(100, Math.max(0, row.render_progress ?? 0)),
    renderActive: isActiveRenderStatus(renderStatus),
  };
}

export async function listUserProjects(
  supabase: SupabaseClient,
  userId: string,
  limit = 24,
): Promise<{ projects: ProjectListItem[]; error: string | null }> {
  const { data, error } = await supabase
    .from("projects")
    .select(`id, user_id, title, thumbnail_storage_path, brief, created_at, updated_at, ${PROJECT_RENDER_SELECT}`)
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(limit);

  if (error) return { projects: [], error: error.message };
  const projects = ((data ?? []) as ProjectRow[]).map(rowToListItem);
  return { projects, error: null };
}

export async function fetchProjectById(
  supabase: SupabaseClient,
  projectId: string,
): Promise<{ row: ProjectRow | null; error: string | null }> {
  const { data, error } = await supabase
    .from("projects")
    .select(`id, user_id, title, thumbnail_storage_path, brief, created_at, updated_at, ${PROJECT_RENDER_SELECT}`)
    .eq("id", projectId)
    .maybeSingle();

  if (error) return { row: null, error: error.message };
  return { row: (data as ProjectRow | null) ?? null, error: null };
}

export async function createUserProject(
  supabase: SupabaseClient,
  userId: string,
  opts?: { title?: string; id?: string },
): Promise<{ project: ProjectRow | null; error: string | null }> {
  const id = opts?.id ?? crypto.randomUUID();
  const title = opts?.title?.trim() || DEFAULT_TITLE;
  const { data, error } = await supabase
    .from("projects")
    .insert({
      id,
      user_id: userId,
      title,
      brief: {},
    })
    .select("id, user_id, title, thumbnail_storage_path, brief, created_at, updated_at")
    .single();

  if (error) return { project: null, error: error.message };
  return { project: data as ProjectRow, error: null };
}

export async function updateUserProject(
  supabase: SupabaseClient,
  projectId: string,
  patch: {
    title?: string;
    thumbnail_storage_path?: string | null;
    brief?: ProjectBrief;
  },
): Promise<{ error: string | null }> {
  const body: Record<string, unknown> = {};
  if (patch.title != null) body.title = patch.title;
  if (patch.thumbnail_storage_path !== undefined) body.thumbnail_storage_path = patch.thumbnail_storage_path;
  if (patch.brief != null) body.brief = patch.brief;

  const { error } = await supabase.from("projects").update(body).eq("id", projectId);
  return { error: error?.message ?? null };
}

export async function duplicateUserProject(
  supabase: SupabaseClient,
  userId: string,
  sourceId: string,
): Promise<{ project: ProjectRow | null; error: string | null }> {
  const { row, error: fetchErr } = await fetchProjectById(supabase, sourceId);
  if (fetchErr) return { project: null, error: fetchErr };
  if (!row || row.user_id !== userId) return { project: null, error: "Project not found." };

  const brief = normalizeProjectBrief(row.brief);
  const newId = crypto.randomUUID();
  const copyTitle = `${row.title?.trim() || DEFAULT_TITLE} (copy)`;
  const nextBrief: ProjectBrief | Record<string, never> = brief
    ? {
        ...brief,
        id: newId,
        createdAt: new Date().toISOString(),
      }
    : {};

  const { data, error } = await supabase
    .from("projects")
    .insert({
      id: newId,
      user_id: userId,
      title: copyTitle,
      thumbnail_storage_path: row.thumbnail_storage_path,
      brief: nextBrief,
    })
    .select("id, user_id, title, thumbnail_storage_path, brief, created_at, updated_at")
    .single();

  if (error) return { project: null, error: error.message };
  return { project: data as ProjectRow, error: null };
}

export async function deleteUserProject(
  supabase: SupabaseClient,
  projectId: string,
): Promise<{ error: string | null }> {
  const { error } = await supabase.from("projects").delete().eq("id", projectId);
  return { error: error?.message ?? null };
}

export function projectRowToBrief(row: ProjectRow): ProjectBrief | null {
  const brief = normalizeProjectBrief(row.brief);
  if (!brief) return null;
  return {
    ...brief,
    id: row.id,
    createdAt: brief.createdAt || row.created_at,
  };
}
