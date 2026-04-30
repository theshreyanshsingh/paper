'use client';

import { useParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { AgentThreadsProvider } from '@/components/dashboard/agent-threads-context';
import { DashboardShell } from '@/components/dashboard/workspace-dashboard';

/**
 * Keeps a single `DashboardShell` instance across `/dashboard` and `/w/[workspaceId]/*` so the sidebar
 * does not unmount/remount (and Framer Motion does not replay enter animations) on primary nav.
 */
export function DashboardShellLayout({
  children,
  fallbackWorkspaceId,
  email,
  displayName,
}: {
  children: ReactNode;
  fallbackWorkspaceId: string;
  email: string;
  displayName?: string | null;
}) {
  const params = useParams();
  const raw = params?.workspaceId;
  const workspaceId = typeof raw === 'string' && raw.length > 0 ? raw : fallbackWorkspaceId;

  return (
    <AgentThreadsProvider workspaceId={workspaceId}>
      <DashboardShell workspaceId={workspaceId} email={email} displayName={displayName}>
        {children}
      </DashboardShell>
    </AgentThreadsProvider>
  );
}
