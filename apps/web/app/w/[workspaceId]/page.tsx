import { auth } from '@/auth';
import { WorkspaceDashboard } from '@/components/dashboard/workspace-dashboard';
import { redirect } from 'next/navigation';

type Props = { params: Promise<{ workspaceId: string }> };

export default async function WorkspaceHome({ params }: Props) {
  const { workspaceId } = await params;
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/w/${workspaceId}`)}`);
  }
  return (
    <WorkspaceDashboard
      currentView="workspace"
      workspaceId={workspaceId}
      userName={session.user.name || email}
      email={email}
    />
  );
}
