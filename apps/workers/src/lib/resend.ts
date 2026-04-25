import type { PaperBindings } from '../types';

const RESEND_API = 'https://api.resend.com/emails';

export async function sendResendEmail(
  env: PaperBindings,
  input: {
    to: string;
    subject: string;
    html: string;
    text: string;
    idempotencyKey?: string;
  }
): Promise<{ id: string } | { skipped: true }> {
  const key = env.RESEND_API_KEY;
  if (!key) {
    return { skipped: true };
  }

  const from = env.EMAIL_FROM ?? 'Paper <notifications@example.com>';
  const r = await fetch(RESEND_API, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: input.subject,
      html: input.html,
      text: input.text,
    }),
  });

  if (!r.ok) {
    const text = await r.text();
    throw new Error(`Resend ${r.status}: ${text}`);
  }

  const json = (await r.json()) as { id?: string };
  return { id: json.id ?? 'unknown' };
}
