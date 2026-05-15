import type { SupabaseClient } from "@supabase/supabase-js";

import { applyProjectBriefToSession } from "./brief";
import { DEFAULT_EDIT_STYLE_PRESET } from "./edit-style-presets";
import { getProjectResumeHref } from "./project-routing";
import { fetchProjectById, projectRowToBrief } from "./projects";

export type OpenProjectResult =
  | { ok: true; href: string }
  | { ok: false; error: string };

/** Load project from Supabase into sessionStorage and return resume route. */
export async function openProjectInSession(
  supabase: SupabaseClient,
  projectId: string,
  userId: string,
): Promise<OpenProjectResult> {
  const { row, error } = await fetchProjectById(supabase, projectId);
  if (error) return { ok: false, error };
  if (!row || row.user_id !== userId) return { ok: false, error: "Project not found." };

  const brief = projectRowToBrief(row);
  if (brief) {
    applyProjectBriefToSession(brief);
    return { ok: true, href: getProjectResumeHref(brief) };
  }

  applyProjectBriefToSession({
    id: row.id,
    createdAt: row.created_at,
    editingPrompt: "",
    platform: "tiktok",
    style: "cinematic",
    mood: "emotional",
    lengthSec: 30,
    editStylePreset: DEFAULT_EDIT_STYLE_PRESET,
    videoStoragePaths: [],
  });
  return { ok: true, href: "/upload" };
}
