/**
 * Dashboard URL for an Ask Paper thread. `ws` carries the thread's own workspace when it isn't the
 * personal one (e.g. a chat about a team recording), so reloads and follow-ups keep using it.
 */
export function dashboardThreadHref(threadId: string, workspaceId?: string | null): string {
  const q = new URLSearchParams({ thread: threadId });
  if (workspaceId) q.set('ws', workspaceId);
  return `/dashboard?${q.toString()}`;
}
