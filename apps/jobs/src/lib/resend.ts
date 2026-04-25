const RESEND_API = 'https://api.resend.com/emails';

export async function sendResendEmail(input: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  idempotencyKey: string;
}): Promise<{ id: string } | { skipped: true }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    // eslint-disable-next-line no-console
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
    }),
  });
  if (!r.ok) {
    const t = await r.text();
    throw new Error(`Resend ${r.status}: ${t}`);
  }
  const j = (await r.json()) as { id?: string };
  return { id: j.id ?? 'unknown' };
}
