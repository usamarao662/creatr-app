import { WorkspaceShell } from "@/components/shell/WorkspaceShell";
import { ProjectsDashboard } from "@/components/dashboard/ProjectsDashboard";

export default function DashboardPage() {
  return (
    <WorkspaceShell activeHref="/dashboard">
      <ProjectsDashboard />
    </WorkspaceShell>
  );
}
