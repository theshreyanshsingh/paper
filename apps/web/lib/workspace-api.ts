import { WORKER_FETCH_TIMEOUT_MS, WORKER_SLOW_FETCH_TIMEOUT_MS } from '@/lib/worker-error-response';

function workerBase(): string {
  return (process.env.PAPER_API_BASE ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
}

function internalSecret(): string {
  const internal = process.env.PAPER_INTERNAL_SECRET;
  if (!internal) {
    throw new Error('PAPER_INTERNAL_SECRET is not set');
  }
  return internal;
}

async function postInternal<T>(
  path: string,
  body: unknown,
  timeoutMs: number = WORKER_FETCH_TIMEOUT_MS
): Promise<T> {
  const res = await fetch(`${workerBase()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': internalSecret() },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Worker request failed (${res.status})${text ? `: ${text}` : ''}`);
  }
  return (await res.json()) as T;
}

export async function postInternalResult<T>(
  path: string,
  body: unknown,
  timeoutMs: number = WORKER_FETCH_TIMEOUT_MS
): Promise<
  { ok: true; data: T } | { ok: false; status: number; body: unknown }
> {
  const res = await fetch(`${workerBase()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': internalSecret() },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    return { ok: false, status: res.status, body: data };
  }
  return { ok: true, data: data as T };
}

export type WorkspaceTeamMember = {
  /** D1 `users.id` (workspace membership key), not NextAuth `web_user_id`. */
  userId: string;
  role: string;
  email: string;
  name: string | null;
};

export type WorkspacePendingInvite = {
  id: string;
  email: string;
  role: string;
  createdAt: number;
};

export type WorkspaceTeamSnapshot = {
  /** D1 user id for the signed-in member (same as `WorkspaceTeamMember.userId`). */
  currentUserId: string;
  currentUserRole: string;
  membersCanInvite: boolean;
  members: WorkspaceTeamMember[];
  pendingInvites: WorkspacePendingInvite[];
};

export async function fetchWorkspaceTeamSnapshot(input: {
  webUserId: string;
  workspaceId: string;
}): Promise<WorkspaceTeamSnapshot> {
  return postInternal<WorkspaceTeamSnapshot>('/v1/internal/workspace/team-snapshot', input);
}

export type InviteWorkspaceMemberResult =
  | { ok: true; kind: 'already_member' }
  | { ok: true; kind: 'added_existing_user' }
  | { ok: true; kind: 'invite_pending' }
  | { ok: true; kind: 'invite_created'; token: string };

export async function inviteWorkspaceMember(input: {
  webUserId: string;
  workspaceId: string;
  email: string;
  role?: 'admin' | 'member' | 'viewer';
}): Promise<InviteWorkspaceMemberResult> {
  return postInternal(`/v1/internal/workspace/invite-member`, input);
}

export async function inviteWorkspaceMemberSafe(input: {
  webUserId: string;
  workspaceId: string;
  email: string;
  role?: 'admin' | 'member' | 'viewer';
}): Promise<
  | { ok: true; data: InviteWorkspaceMemberResult }
  | { ok: false; status: number; body: unknown }
> {
  return postInternalResult<InviteWorkspaceMemberResult>('/v1/internal/workspace/invite-member', input);
}

export async function fetchWorkspaceInviteMeta(input: { token: string }): Promise<{
  email: string;
  workspaceId: string;
  workspaceName: string;
  expiresAt: number | null;
}> {
  return postInternal('/v1/internal/workspace/invite-meta', input);
}

export async function acceptWorkspaceInvite(input: {
  webUserId: string;
  token: string;
}): Promise<{ ok: true; workspaceId: string; alreadyMember: boolean }> {
  return postInternal('/v1/internal/workspace/accept-invite', input);
}

export async function revokeWorkspaceInvite(input: {
  webUserId: string;
  workspaceId: string;
  inviteId: string;
}): Promise<{ ok: true }> {
  return postInternal('/v1/internal/workspace/revoke-invite', input);
}

export async function removeWorkspaceMember(input: {
  webUserId: string;
  workspaceId: string;
  targetUserId: string;
}): Promise<{ ok: true }> {
  return postInternal('/v1/internal/workspace/remove-member', input);
}

export async function updateWorkspaceMemberRole(input: {
  webUserId: string;
  workspaceId: string;
  targetUserId: string;
  role: 'admin' | 'member' | 'viewer';
}): Promise<{ ok: true }> {
  return postInternal('/v1/internal/workspace/update-member-role', input);
}

export async function updateWorkspacePolicies(input: {
  webUserId: string;
  workspaceId: string;
  membersCanInvite: boolean;
}): Promise<{ ok: boolean }> {
  return postInternal('/v1/internal/workspace/update-settings', input);
}

export async function fetchUserPreferences(input: { webUserId: string }): Promise<{
  popupAiModelId: string | null;
  dashboardChatModelId: string | null;
  participantEmailsEnabled: boolean;
  /** IANA timezone captured from the browser; null until the dashboard has saved one (digest uses UTC). */
  timezone: string | null;
  weeklyDigestEnabled: boolean;
}> {
  return postInternal('/v1/internal/user/preferences-get', input);
}

export async function saveUserPreferences(input: {
  webUserId: string;
  popupAiModelId?: string | null;
  dashboardChatModelId?: string | null;
  participantEmailsEnabled?: boolean;
  weeklyDigestEnabled?: boolean;
  timezone?: string;
}): Promise<{ ok: boolean; timezone?: string | null }> {
  return postInternal('/v1/internal/user/preferences-set', input);
}

/** Public signed unsubscribe link (no session): the Worker verifies the HMAC token. */
export async function unsubscribeWeeklyDigest(input: {
  userId: string;
  token: string;
}): Promise<{ ok: true; data: { ok: true } } | { ok: false; status: number; body: unknown }> {
  return postInternalResult<{ ok: true }>('/v1/internal/weekly-digest/unsubscribe', input);
}

export type KnowledgeDocumentRow = {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  createdAt: number;
};

export async function fetchKnowledgeDocuments(input: {
  webUserId: string;
  workspaceId: string;
}): Promise<{ documents: KnowledgeDocumentRow[] }> {
  return postInternal('/v1/internal/workspace/knowledge-list', input);
}

export async function uploadKnowledgeDocument(input: {
  webUserId: string;
  workspaceId: string;
  filename: string;
  contentType: string;
  dataBase64: string;
}): Promise<{ ok: boolean; id: string }> {
  return postInternal('/v1/internal/workspace/knowledge-upload', input, WORKER_SLOW_FETCH_TIMEOUT_MS);
}

export type WorkspaceChannelListItem = {
  id: string;
  slug: string;
  name: string;
  createdAt: number;
};

export async function fetchWorkspaceChannels(input: {
  webUserId: string;
  workspaceId: string;
}): Promise<{ channels: WorkspaceChannelListItem[] }> {
  return postInternal('/v1/internal/workspace/channels-list', input);
}

export async function createWorkspaceChannel(input: {
  webUserId: string;
  workspaceId: string;
  name: string;
}): Promise<{ channel: { id: string; slug: string; name: string; createdAt: number } }> {
  return postInternal('/v1/internal/workspace/channel-create', input);
}

export type WorkspaceChannelMember = {
  userId: string;
  email: string;
  name: string | null;
};

export async function fetchWorkspaceChannel(input: {
  webUserId: string;
  workspaceId: string;
  channelId: string;
}): Promise<{
  channel: { id: string; slug: string; name: string; createdAt: number };
  members: WorkspaceChannelMember[];
}> {
  return postInternal('/v1/internal/workspace/channel-get', input);
}

export async function addWorkspaceChannelMember(input: {
  webUserId: string;
  workspaceId: string;
  channelId: string;
  targetUserId: string;
}): Promise<{ ok: true; kind: 'added' | 'already_member' }> {
  return postInternal('/v1/internal/workspace/channel-add-member', input);
}

export async function addWorkspaceChannelMemberResult(input: {
  webUserId: string;
  workspaceId: string;
  channelId: string;
  targetUserId: string;
}): Promise<
  { ok: true; data: { ok: true; kind: 'added' | 'already_member' } } | { ok: false; status: number; body: unknown }
> {
  return postInternalResult<{ ok: true; kind: 'added' | 'already_member' }>(
    '/v1/internal/workspace/channel-add-member',
    input
  );
}

export async function getWorkspaceGoogleCalendar(input: {
  webUserId: string;
  workspaceId: string;
}): Promise<{ connected: boolean }> {
  return postInternal('/v1/internal/workspace/google-calendar-get', input);
}

export async function setWorkspaceGoogleCalendar(input: {
  webUserId: string;
  workspaceId: string;
  connected: boolean;
}): Promise<{ ok: true; connected: boolean }> {
  return postInternal('/v1/internal/workspace/google-calendar-set', input);
}

export type ChannelMessageRow = {
  id: string;
  userId: string;
  body: string;
  createdAt: number;
  author: { email: string; name: string | null };
};

export async function fetchChannelMessages(input: {
  webUserId: string;
  workspaceId: string;
  channelId: string;
  limit?: number;
  /** Older page: `createdAt` and `id` of the oldest message shown (pages are keyed on both). */
  beforeCreatedAt?: number;
  beforeId?: string;
}): Promise<{ messages: ChannelMessageRow[]; hasMore: boolean }> {
  // Disabled in web — do not call workers `channel-messages-list` until re-enabled.
  // return postInternal('/v1/internal/workspace/channel-messages-list', input);
  void input;
  return { messages: [], hasMore: false };
}

export async function postChannelMessage(input: {
  webUserId: string;
  workspaceId: string;
  channelId: string;
  body: string;
}): Promise<{ message: ChannelMessageRow }> {
  // Disabled in web — do not call workers `channel-message-post` until re-enabled.
  // return postInternal('/v1/internal/workspace/channel-message-post', input);
  void input;
  throw new Error('Channel messages API disabled');
}

export async function updateWorkspaceChannel(input: {
  webUserId: string;
  workspaceId: string;
  channelId: string;
  name: string;
}): Promise<{ ok: true; channel: { id: string; name: string } }> {
  return postInternal('/v1/internal/workspace/channel-update', input);
}

export async function deleteWorkspaceChannel(input: {
  webUserId: string;
  workspaceId: string;
  channelId: string;
}): Promise<{ ok: true }> {
  return postInternal('/v1/internal/workspace/channel-delete', input);
}
