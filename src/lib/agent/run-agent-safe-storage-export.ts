/**
 * Server-only: Video Agent Safe Render — delegates to shared `runSafeStorageRender`.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { BriefLengthSec, EditStylePresetId, ProjectBrief, TranscriptSegment } from "@/lib/project/brief";
import type { RenderFailureDiagnosticsPayload } from "@/lib/render/render-failure-diagnostics";
import { runSafeStorageRender } from "@/lib/render/run-safe-storage-render";
import { resolveSafeRenderSourcePlan } from "@/lib/render/safe-render-sources";

export type AgentSafeExportParams = {
  supabase: SupabaseClient;
  userId: string;
  brief: ProjectBrief;
  lengthSec: BriefLengthSec;
  editStylePreset: EditStylePresetId;
  transcriptSegments: TranscriptSegment[] | null;
  onProgress: (p: { stage: string; detail?: string }) => void;
};

export type AgentSafeExportResult =
  | { ok: true; mp4: Buffer }
  | { ok: false; message: string; diagnostics: RenderFailureDiagnosticsPayload };

export async function runAgentSafeStorageExport(params: AgentSafeExportParams): Promise<AgentSafeExportResult> {
  const { supabase, userId, brief, lengthSec, editStylePreset, transcriptSegments, onProgress } = params;

  const plan = resolveSafeRenderSourcePlan(brief, userId);
  if (!plan || plan.attemptPaths.length === 0) {
    return {
      ok: false,
      message: "No valid video source path on the project brief.",
      diagnostics: {
        attempts: [],
        suggestedFix: "Upload a clip or convert to render-safe MP4 on Preview.",
      },
    };
  }

  const result = await runSafeStorageRender({
    supabase,
    logTag: "agent-render",
    lengthSec,
    editStylePreset,
    transcriptSegments,
    onProgress,
    attemptPaths: plan.attemptPaths,
    proxyKey: plan.proxyKey,
    convertedPath: plan.convertedPath,
    originalPath: plan.originalPath,
    clientProxyPathHint: plan.clientProxyPathHint,
  });

  if (result.ok) {
    return { ok: true, mp4: result.mp4 };
  }
  return { ok: false, message: result.message, diagnostics: result.diagnostics };
}
