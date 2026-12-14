const RESEND_API = 'https://api.resend.com/emails';

export async function sendResendEmail(input: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  idempotencyKey: string;
  /** Extra MIME headers (e.g. `List-Unsubscribe`, `List-Unsubscribe-Post`). */
  headers?: Record<string, string>;
}): Promise<{ id: string } | { skipped: true }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.log('[resend] skip (no RESEND_API_KEY)', input.idempotencyKey);
    return { skipped: true };
  }
  const from = process.env.EMAIL_FROM ?? 'Paper <onboarding@resend.dev>';
  const r = await fetch(RESEND_API, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': input.idempotencyKey,
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: input.subject,
      html: input.html,
      ...(input.text ? { text: input.text } : {}),
      ...(input.headers ? { headers: input.headers } : {}),
    }),
  });
  if (!r.ok) {
    const t = await r.text();
    // `status` lets callers tell a rejected message (4xx) from an outage (5xx / 429).
    throw Object.assign(new Error(`Resend ${r.status}: ${t}`), { status: r.status });
  }
  const j = (await r.json()) as { id?: string };
  return { id: j.id ?? 'unknown' };
}
