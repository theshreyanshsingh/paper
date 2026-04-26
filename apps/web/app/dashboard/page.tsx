import { auth } from '@/auth';
import { DashboardHome, DashboardShell } from '@/components/dashboard/workspace-dashboard';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { PaperStatusCard } from '@/components/paper-status-card';
import { redirect } from 'next/navigation';

export default async function DashboardPage() {
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    redirect('/login?callbackUrl=%2Fdashboard');
  }

  try {
    const ensured = await ensureWebWorkspace({
      webUserId: session.user.id,
      email,
      name: session.user.name ?? null,
    });

    return (
      <DashboardShell currentView="dashboard" workspaceId={ensured.workspaceId} email={email}>
        <DashboardHome />
      </DashboardShell>
    );
  } catch (error) {
    console.error('[dashboard] ensure-user failed', error);
    return (
      <PaperStatusCard
        title="Workspace unavailable"
        message="We could not finish preparing your workspace just yet. Make sure @paper/workers is running and local D1 migrations have been applied, then try again."
      />
    );
  }
}
