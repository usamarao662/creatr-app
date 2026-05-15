"use client";

import { AiProcessingWorkspace } from "@/components/processing/AiProcessingWorkspace";
import { WorkspaceShell } from "@/components/shell/WorkspaceShell";

export default function ProcessingPage() {
  return (
    <WorkspaceShell activeHref="/processing">
      <AiProcessingWorkspace />
    </WorkspaceShell>
  );
}
