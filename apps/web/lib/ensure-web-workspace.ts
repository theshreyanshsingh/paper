import { WORKER_FETCH_TIMEOUT_MS } from '@/lib/worker-error-response';

type EnsureWebWorkspaceInput = {
  webUserId: string;
  email: string;
  name?: string | null;
};

type EnsureWebWorkspaceResult = {
  d1UserId: string;
  workspaceId: string;
};

export async function ensureWebWorkspace(
  input: EnsureWebWorkspaceInput
): Promise<EnsureWebWorkspaceResult> {
  const base = (process.env.PAPER_API_BASE ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
  const internal = process.env.PAPER_INTERNAL_SECRET;
  if (!internal) {
    throw new Error('PAPER_INTERNAL_SECRET is not set');
  }

  const res = await fetch(`${base}/v1/internal/extension/ensure-user`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': internal },
    body: JSON.stringify({
      webUserId: input.webUserId,
      email: input.email.trim().toLowerCase(),
      name: input.name ?? null,
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(WORKER_FETCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`ensure-user failed (${res.status})${text ? `: ${text}` : ''}`);
  }

  const raw = (await res.json()) as Partial<EnsureWebWorkspaceResult>;
  if (!raw.d1UserId || !raw.workspaceId) {
    throw new Error('Invalid ensure-user response');
  }

  return {
    d1UserId: raw.d1UserId,
    workspaceId: raw.workspaceId,
  };
}
