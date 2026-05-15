import { CreativePromptWorkspace } from "@/components/prompt/CreativePromptWorkspace";
import { WorkspaceShell } from "@/components/shell/WorkspaceShell";

export default function PromptPage() {
  return (
    <WorkspaceShell activeHref="/prompt">
      <CreativePromptWorkspace />
    </WorkspaceShell>
  );
}
