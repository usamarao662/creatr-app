import type { ProjectBrief } from "./brief";

/** Best workspace route to resume an opened project. */
export function getProjectResumeHref(brief: ProjectBrief | null): string {
  if (!brief) return "/upload";
  const paths = brief.videoStoragePaths?.length ?? 0;
  if (
    brief.lastRenderStoragePath ||
    brief.aiEditTimelinePlan ||
    brief.aiDirectorPlan ||
    brief.videoAnalysis ||
    brief.transcript
  ) {
    return "/preview";
  }
  if (brief.editingPrompt?.trim() && paths > 0) return "/processing";
  if (paths > 0) return "/prompt";
  return "/upload";
}
