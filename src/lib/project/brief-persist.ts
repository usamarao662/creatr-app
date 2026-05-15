import type { SupabaseClient } from "@supabase/supabase-js";

import type { ProjectBrief } from "./brief";
import {
  deriveProjectTitle,
  deriveThumbnailPath,
  updateUserProject,
} from "./projects";

let persistChain: Promise<void> = Promise.resolve();

/** Queue Supabase brief sync (best-effort; sessionStorage remains source of truth for MVP). */
export function queuePersistProjectBrief(
  supabase: SupabaseClient,
  projectId: string,
  brief: ProjectBrief,
): void {
  persistChain = persistChain
    .then(async () => {
      const title = deriveProjectTitle(brief);
      const thumbnail_storage_path = deriveThumbnailPath(brief);
      const { error } = await updateUserProject(supabase, projectId, {
        title,
        thumbnail_storage_path,
        brief: { ...brief, id: projectId },
      });
      if (error) console.warn("[Creatr] project persist:", error);
    })
    .catch((e) => {
      console.warn("[Creatr] project persist failed:", e);
    });
}
