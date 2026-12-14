import { auth } from '@/auth';
import { workerStatusFromError } from '@/lib/worker-error-response';
import { fetchKnowledgeDocuments, fetchUserPreferences } from '@/lib/workspace-api';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { WorkspaceSettingsClient } from './workspace-settings-client';

/** Sections reachable by `?section=` (validated here: the client module's exports are client-only). */
const LINKABLE_SECTIONS = ['recording-privacy', 'ai', 'notifications'] as const;

type Props = {
  params: Promise<{ workspaceId: string }>;
  searchParams: Promise<{ section?: string | string[] }>;
};

export default async function WorkspaceSettingsPage({ params, searchParams }: Props) {
  const { workspaceId } = await params;
  const { section } = await searchParams;
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/w/${workspaceId}/settings`)}`);
  }

  // Any workspace the user belongs to (not only the personal one). The knowledge list doubles as
  // the membership check: the Worker answers 403 for non-members.
  const [prefs, knowledge] = await Promise.all([
    fetchUserPreferences({ webUserId: session.user.id }).catch(() => ({
      popupAiModelId: null as string | null,
      dashboardChatModelId: null as string | null,
      participantEmailsEnabled: true,
      timezone: null as string | null,
      weeklyDigestEnabled: true,
    })),
    fetchKnowledgeDocuments({ webUserId: session.user.id, workspaceId }).catch((error) =>
      workerStatusFromError(error) === 403 ? null : { documents: [] }
    ),
  ]);

  if (!knowledge) {
    return (
      <div className="mx-auto max-w-lg px-4 py-8 text-xs text-neutral-700">
        <p className="font-medium text-neutral-900">You&apos;re not a member of this workspace.</p>
        <p className="mt-2 text-neutral-600">
          Ask a workspace admin to invite you, or{' '}
          <Link href="/dashboard" className="underline underline-offset-2">
            go back to your dashboard
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <WorkspaceSettingsClient
      workspaceId={workspaceId}
      initialPopupModelId={prefs.popupAiModelId}
      initialDashboardModelId={prefs.dashboardChatModelId}
      initialKnowledgeDocs={knowledge.documents}
      initialParticipantEmailsEnabled={prefs.participantEmailsEnabled !== false}
      initialWeeklyDigestEnabled={prefs.weeklyDigestEnabled !== false}
      initialTimezone={prefs.timezone ?? null}
      initialSection={LINKABLE_SECTIONS.find((s) => s === section)}
    />
  );
}
