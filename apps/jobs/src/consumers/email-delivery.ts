import type { EmailDeliveryEvent } from '@paper/shared';
import { sendResendEmail } from '../lib/resend';

export async function processEmailDelivery(ev: EmailDeliveryEvent): Promise<void> {
  const base = process.env.PAPER_API_BASE?.replace(/\/$/, '');
  const secret = process.env.PAPER_INTERNAL_SECRET;
  if (base && secret) {
    const dup = await fetch(
      `${base}/v1/internal/email-delivery/by-key/${encodeURIComponent(ev.idempotencyKey)}`,
      { headers: { 'X-Paper-Internal': secret } }
    );
    if (dup.ok) {
      const d = (await dup.json()) as { delivered?: boolean };
      if (d.delivered) {
        // eslint-disable-next-line no-console
        console.log('[email] skip (already in D1 log)', ev.idempotencyKey);
        return;
      }
    }
  }
  let to = 'self-host@example.com';
  if (base && secret) {
    const r = await fetch(`${base}/v1/internal/users/${encodeURIComponent(ev.userId)}`, {
      headers: { 'X-Paper-Internal': secret },
    });
    if (r.ok) {
      const u = (await r.json()) as { email?: string };
      if (u.email) {
        to = u.email;
      }
    }
  }
  const sent = await sendResendEmail({
    to,
    subject: 'Your Paper transcript is ready',
    html: `<p>Meeting ${ev.meetingId} in workspace ${ev.workspaceId}</p><p><a href="https://paper.example.com">Open Paper</a></p>`,
    idempotencyKey: ev.idempotencyKey,
  });
  if (!base || !secret || 'skipped' in sent) {
    return;
  }
  const resendId = 'id' in sent ? sent.id : undefined;
  if (resendId) {
    await fetch(`${base}/v1/internal/email-delivery/record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Paper-Internal': secret },
      body: JSON.stringify({
        meetingId: ev.meetingId,
        userId: ev.userId,
        kind: 'transcript_ready' as const,
        idempotencyKey: ev.idempotencyKey,
        resendMessageId: resendId,
      }),
    });
  }
}
