import { PreviewWorkspace } from "@/components/preview/PreviewWorkspace";
import { WorkspaceShell } from "@/components/shell/WorkspaceShell";

export default function PreviewPage() {
  return (
    <WorkspaceShell activeHref="/preview">
      <PreviewWorkspace />
    </WorkspaceShell>
  );
}
