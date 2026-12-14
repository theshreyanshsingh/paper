import { auth } from '@/auth';
import { workerStatusFromError } from '@/lib/worker-error-response';
import { fetchWorkspaceTeamSnapshot } from '@/lib/workspace-api';
import Link from 'next/link';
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

  // Any workspace the user belongs to (not only the personal one); the Worker checks membership.
  let snapshot;
  try {
    snapshot = await fetchWorkspaceTeamSnapshot({
      webUserId: session.user.id,
      workspaceId,
    });
  } catch (error) {
    if (workerStatusFromError(error) === 403) {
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
    console.error('[teams] team snapshot failed', error);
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
