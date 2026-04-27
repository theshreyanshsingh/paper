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

async function postInternal<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${workerBase()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': internalSecret() },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Worker request failed (${res.status})${text ? `: ${text}` : ''}`);
  }
  return (await res.json()) as T;
}

export async function postInternalResult<T>(path: string, body: unknown): Promise<
  { ok: true; data: T } | { ok: false; status: number; body: unknown }
> {
  const res = await fetch(`${workerBase()}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': internalSecret() },
    body: JSON.stringify(body),
    cache: 'no-store',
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
}> {
  return postInternal('/v1/internal/user/preferences-get', input);
}

export async function saveUserPreferences(input: {
  webUserId: string;
  popupAiModelId: string | null;
}): Promise<{ ok: boolean }> {
  return postInternal('/v1/internal/user/preferences-set', input);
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
  return postInternal('/v1/internal/workspace/knowledge-upload', input);
}
