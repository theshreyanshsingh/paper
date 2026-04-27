import { auth } from '@/auth';
import { ensureWebWorkspace } from '@/lib/ensure-web-workspace';
import { fetchWorkspaceTeamSnapshot } from '@/lib/workspace-api';
import { redirect } from 'next/navigation';
import { TeamsPageClient } from './teams-page-client';

type Props = { params: Promise<{ workspaceId: string }> };

export default async function WorkspaceTeamsPage({ params }: Props) {
  const { workspaceId } = await params;
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/w/${workspaceId}/teams`)}`);
  }

  const ensured = await ensureWebWorkspace({
    webUserId: session.user.id,
    email,
    name: session.user.name ?? null,
  });

  if (ensured.workspaceId !== workspaceId) {
    redirect(`/w/${encodeURIComponent(ensured.workspaceId)}/teams`);
  }

  let snapshot;
  try {
    snapshot = await fetchWorkspaceTeamSnapshot({
      webUserId: session.user.id,
      workspaceId,
    });
  } catch {
    return (
      <div className="mx-auto max-w-lg px-4 py-8 text-xs text-neutral-700">
        <p className="text-red-700">Could not load team for this workspace.</p>
        <p className="mt-2 text-neutral-600">
          If you just added team features, apply D1 migration <code className="rounded bg-neutral-100 px-1">0007_workspace_team_settings_knowledge.sql</code> and
          restart the worker.
        </p>
      </div>
    );
  }

  return <TeamsPageClient workspaceId={workspaceId} initialSnapshot={snapshot} />;
}
