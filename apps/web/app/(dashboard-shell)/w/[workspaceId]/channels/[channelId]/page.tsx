import { auth } from '@/auth';
import { fetchWorkspaceChannel } from '@/lib/workspace-api';
import { notFound, redirect } from 'next/navigation';
import { ChannelPageClient } from './channel-page-client';

type Props = { params: Promise<{ workspaceId: string; channelId: string }> };

export default async function ChannelPage({ params }: Props) {
  const { workspaceId, channelId } = await params;
  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/w/${workspaceId}/channels/${channelId}`)}`);
  }
  const email = session.user.email;
  if (!email) {
    notFound();
  }

  let data: Awaited<ReturnType<typeof fetchWorkspaceChannel>>;
  try {
    data = await fetchWorkspaceChannel({
      webUserId: session.user.id,
      workspaceId,
      channelId,
    });
  } catch {
    notFound();
  }

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden bg-white">
      <ChannelPageClient
        workspaceId={workspaceId}
        channelId={channelId}
        currentUserEmail={email}
        initialChannel={data.channel}
        initialMembers={data.members}
      />
    </div>
  );
}
