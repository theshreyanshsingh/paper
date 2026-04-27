import { auth } from '@/auth';
import { listWorkspaceRecordings } from '@/lib/recordings';
import { redirect } from 'next/navigation';
import { MeetingsPageClient } from './meetings-page-client';

type Props = { params: Promise<{ workspaceId: string }> };

export default async function WorkspaceHome({ params }: Props) {
  const { workspaceId } = await params;
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/w/${workspaceId}`)}`);
  }

  const [mineRecordings, sharedRecordings] = await Promise.all([
    listWorkspaceRecordings({
      webUserId: session.user.id,
      workspaceId,
      limit: 50,
      scope: 'mine',
    }).catch((error) => {
      console.error('[meetings] recording list (mine) failed', error);
      return [];
    }),
    listWorkspaceRecordings({
      webUserId: session.user.id,
      workspaceId,
      limit: 50,
      scope: 'shared',
    }).catch((error) => {
      console.error('[meetings] recording list (shared) failed', error);
      return [];
    }),
  ]);

  const hostDisplayName = session.user.name?.trim() || email;

  return (
    <MeetingsPageClient
      workspaceId={workspaceId}
      initialMineRecordings={mineRecordings}
      initialSharedRecordings={sharedRecordings}
      hostDisplayName={hostDisplayName}
      hostEmail={email}
    />
  );
}
