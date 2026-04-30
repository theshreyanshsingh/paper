import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { fetchKnowledgeDocuments, fetchUserPreferences } from '@/lib/workspace-api';
import { redirect } from 'next/navigation';
import { WorkspaceSettingsClient } from './workspace-settings-client';

type Props = { params: Promise<{ workspaceId: string }> };

export default async function WorkspaceSettingsPage({ params }: Props) {
  const { workspaceId } = await params;
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/w/${workspaceId}/settings`)}`);
  }

  const ensured = await ensureWebWorkspace({
    webUserId: session.user.id,
    email,
    name: session.user.name ?? null,
  });

  if (ensured.workspaceId !== workspaceId) {
    redirect(`/w/${encodeURIComponent(ensured.workspaceId)}/settings`);
  }

  const [prefs, knowledge] = await Promise.all([
    fetchUserPreferences({ webUserId: session.user.id }).catch(() => ({
      popupAiModelId: null as string | null,
      dashboardChatModelId: null as string | null,
      participantEmailsEnabled: true,
    })),
    fetchKnowledgeDocuments({ webUserId: session.user.id, workspaceId }).catch(() => ({ documents: [] })),
  ]);

  return (
    <WorkspaceSettingsClient
      workspaceId={workspaceId}
      initialPopupModelId={prefs.popupAiModelId}
      initialDashboardModelId={prefs.dashboardChatModelId}
      initialKnowledgeDocs={knowledge.documents}
      initialParticipantEmailsEnabled={prefs.participantEmailsEnabled !== false}
    />
  );
}
