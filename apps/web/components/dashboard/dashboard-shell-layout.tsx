'use client';

import { useParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { AgentThreadsProvider } from '@/components/dashboard/agent-threads-context';
import { DashboardShell } from '@/components/dashboard/workspace-dashboard';
import { MeetingsRecordingSearchProvider } from '@/components/dashboard/meetings-recording-search-context';
import { TimezoneSync } from '@/components/dashboard/timezone-sync';

/**
 * Keeps a single `DashboardShell` instance across `/dashboard` and `/w/[workspaceId]/*` so the sidebar
 * does not unmount/remount (and Framer Motion does not replay enter animations) on primary nav.
 */
export function DashboardShellLayout({
  children,
  fallbackWorkspaceId,
  userId,
  email,
  displayName,
}: {
  children: ReactNode;
  fallbackWorkspaceId: string;
  /** D1 user id (keys the once-per-change timezone sync in this browser). */
  userId: string;
  email: string;
  displayName?: string | null;
}) {
  const params = useParams();
  const raw = params?.workspaceId;
  const workspaceId = typeof raw === 'string' && raw.length > 0 ? raw : fallbackWorkspaceId;

  return (
    <MeetingsRecordingSearchProvider workspaceId={workspaceId}>
      <AgentThreadsProvider homeWorkspaceId={fallbackWorkspaceId}>
        <DashboardShell workspaceId={workspaceId} email={email} displayName={displayName}>
          {children}
        </DashboardShell>
        <TimezoneSync userId={userId} />
      </AgentThreadsProvider>
    </MeetingsRecordingSearchProvider>
  );
}
