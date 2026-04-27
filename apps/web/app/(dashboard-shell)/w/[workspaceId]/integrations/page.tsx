import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { IntegrationsPageClient } from './integrations-page-client';

type Props = { params: Promise<{ workspaceId: string }> };

export default async function IntegrationsPage({ params }: Props) {
  const { workspaceId } = await params;
  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/w/${workspaceId}/integrations`)}`);
  }
  return <IntegrationsPageClient workspaceId={workspaceId} />;
}
