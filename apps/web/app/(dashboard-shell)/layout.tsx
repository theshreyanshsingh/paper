import { auth } from '@/auth';
import { DashboardShellLayout } from '@/components/dashboard/dashboard-shell-layout';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { PaperStatusCard } from '@/components/paper-status-card';
import { isOnboardingComplete } from '@/lib/web-user-onboarding';
import { redirect } from 'next/navigation';

export default async function DashboardShellRouteGroupLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    redirect('/login?callbackUrl=%2Fdashboard');
  }

  if (!(await isOnboardingComplete(session.user.id))) {
    redirect('/onboarding');
  }

  try {
    const ensured = await ensureWebWorkspace({
      webUserId: session.user.id,
      email,
      name: session.user.name ?? null,
    });

    return (
      <DashboardShellLayout
        fallbackWorkspaceId={ensured.workspaceId}
        userId={ensured.d1UserId}
        email={email}
        displayName={session.user.name ?? null}
      >
        {children}
      </DashboardShellLayout>
    );
  } catch (error) {
    console.error('[dashboard-shell] ensure-user failed', error);
    return (
      <PaperStatusCard
        title="Workspace unavailable"
        message="We could not finish preparing your workspace just yet. Make sure @paper/workers is running and local D1 migrations have been applied, then try again."
      />
    );
  }
}
