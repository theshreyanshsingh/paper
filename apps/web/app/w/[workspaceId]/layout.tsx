import { auth } from '@/auth';
import { DashboardShell } from '@/components/dashboard/workspace-dashboard';
import { safeCallbackUrl } from '@/lib/safe-callback-url';
import { redirect } from 'next/navigation';

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ workspaceId: string }>;
}) {
  const session = await auth();
  const { workspaceId } = await params;
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    const path = `/w/${workspaceId}`;
    redirect(`/login?callbackUrl=${encodeURIComponent(safeCallbackUrl(path, '/'))}`);
  }
  return (
    <DashboardShell workspaceId={workspaceId} email={email}>
      {children}
    </DashboardShell>
  );
}
