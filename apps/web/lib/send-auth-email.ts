import { WORKER_FETCH_TIMEOUT_MS } from '@/lib/worker-error-response';

type AuthEmailPayload =
  | {
      kind: 'otp_code';
      to: string;
      code: string;
    }
  | {
      kind: 'welcome';
      to: string;
      name?: string | null;
    }
  | {
      kind: 'sign_in_activity';
      to: string;
      name?: string | null;
      provider: 'email' | 'google' | 'github';
      occurredAt?: string;
    };

async function postAuthEmail(payload: AuthEmailPayload): Promise<{ sent: boolean; skipped?: boolean }> {
  const base = (process.env.PAPER_API_BASE ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
  const internal = process.env.PAPER_INTERNAL_SECRET;
  if (!internal) {
    throw new Error('PAPER_INTERNAL_SECRET is not set');
  }

  const res = await fetch(`${base}/v1/internal/mail/auth`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Paper-Internal': internal,
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(WORKER_FETCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`auth mail failed (${res.status})${text ? `: ${text}` : ''}`);
  }

  const json = (await res.json().catch(() => ({}))) as { skipped?: boolean };
  return { sent: true, skipped: json.skipped };
}

export async function sendOtpEmail(to: string, code: string): Promise<{ sent: boolean; skipped?: boolean }> {
  return postAuthEmail({ kind: 'otp_code', to, code });
}

export async function sendPostSignInEmail(input: {
  to: string;
  name?: string | null;
  provider: 'email' | 'google' | 'github';
  created: boolean;
}): Promise<void> {
  if (input.created) {
    await postAuthEmail({
      kind: 'welcome',
      to: input.to,
      name: input.name ?? null,
    });
    return;
  }

  await postAuthEmail({
    kind: 'sign_in_activity',
    to: input.to,
    name: input.name ?? null,
    provider: input.provider,
    occurredAt: new Date().toISOString(),
  });
}
