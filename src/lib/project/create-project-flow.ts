import type { SupabaseClient } from "@supabase/supabase-js";

import { clearProjectSession, writeActiveProjectId } from "./brief";
import { createUserProject } from "./projects";

export type CreateProjectResult =
  | { ok: true; projectId: string }
  | { ok: false; error: string };

/** Clear ephemeral session and create a new Supabase project row. */
export async function startNewProjectFlow(
  supabase: SupabaseClient,
  userId: string,
  title?: string,
): Promise<CreateProjectResult> {
  clearProjectSession();
  const { project, error } = await createUserProject(supabase, userId, { title });
  if (error || !project) {
    return { ok: false, error: error ?? "Could not create project." };
  }
  writeActiveProjectId(project.id);
  return { ok: true, projectId: project.id };
}
