import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { AutomationsPageClient } from './automations-page-client';

type Props = { params: Promise<{ workspaceId: string }> };

export default async function AutomationsPage({ params }: Props) {
  const { workspaceId } = await params;
  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/w/${workspaceId}/automations`)}`);
  }

  return <AutomationsPageClient />;
}
