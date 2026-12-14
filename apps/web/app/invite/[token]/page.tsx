import { PaperFrame } from '@/components/paper-frame';
import { InviteAcceptClient } from './invite-accept-client';

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <PaperFrame>
      <InviteAcceptClient token={token} />
    </PaperFrame>
  );
}
