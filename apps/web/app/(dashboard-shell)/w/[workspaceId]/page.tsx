import { auth } from '@/auth';
import { listWorkspaceRecordingsPage } from '@/lib/recordings';
import { redirect } from 'next/navigation';
import { MeetingsPageClient } from './meetings-page-client';

type Props = { params: Promise<{ workspaceId: string }> };

const MEETINGS_PAGE_SIZE = 50;

export default async function WorkspaceHome({ params }: Props) {
  const { workspaceId } = await params;
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/w/${workspaceId}`)}`);
  }

  const [minePage, sharedPage] = await Promise.all([
    listWorkspaceRecordingsPage({
      webUserId: session.user.id,
      workspaceId,
      limit: MEETINGS_PAGE_SIZE,
      scope: 'mine',
    }).catch((error) => {
      console.error('[meetings] recording list (mine) failed', error);
      return { recordings: [], nextCursor: null, totalCount: 0 };
    }),
    listWorkspaceRecordingsPage({
      webUserId: session.user.id,
      workspaceId,
      limit: MEETINGS_PAGE_SIZE,
      scope: 'shared',
    }).catch((error) => {
      console.error('[meetings] recording list (shared) failed', error);
      return { recordings: [], nextCursor: null, totalCount: 0 };
    }),
  ]);

  const hostDisplayName = session.user.name?.trim() || email;

  return (
    <MeetingsPageClient
      workspaceId={workspaceId}
      initialMineRecordings={minePage.recordings}
      initialMineNextCursor={minePage.nextCursor}
      initialMineTotalCount={minePage.totalCount}
      initialSharedRecordings={sharedPage.recordings}
      initialSharedNextCursor={sharedPage.nextCursor}
      initialSharedTotalCount={sharedPage.totalCount}
      hostDisplayName={hostDisplayName}
      hostEmail={email}
    />
  );
}
