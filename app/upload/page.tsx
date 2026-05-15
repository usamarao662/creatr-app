import { WorkspaceShell } from "@/components/shell/WorkspaceShell";
import { VideoUploadWorkspace } from "@/components/upload/VideoUploadWorkspace";

export default function UploadPage() {
  return (
    <WorkspaceShell activeHref="/upload">
      <VideoUploadWorkspace />
    </WorkspaceShell>
  );
}
