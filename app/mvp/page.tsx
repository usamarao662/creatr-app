import { WorkspaceShell } from "@/components/shell/WorkspaceShell";
import { MvpChecklistWorkspace } from "@/components/mvp/MvpChecklistWorkspace";

export default function MvpPage() {
  return (
    <WorkspaceShell activeHref="/mvp">
      <MvpChecklistWorkspace />
    </WorkspaceShell>
  );
}
