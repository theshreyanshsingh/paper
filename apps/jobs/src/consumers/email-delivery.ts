import type { EmailDeliveryEvent } from '@paper/shared';
import { renderPaperEmail } from '@paper/shared';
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
  const appUrl =
    (process.env.PAPER_APP_URL ??
      process.env.NEXT_PUBLIC_APP_URL ??
      'http://localhost:3000').replace(/\/$/, '');
  const recordingUrl = `${appUrl}/dashboard`;
  const sent = await sendResendEmail({
    to,
    subject: 'Your Paper transcript is ready',
    html: renderPaperEmail({
      eyebrow: 'Transcript ready',
      title: 'Your transcript is ready',
      intro: 'Paper finished processing your meeting and the transcript is now available.',
      bodyHtml: `
        <p style="margin:0 0 10px;color:#525252;font:400 15px/1.7 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">Meeting ID: ${ev.meetingId}</p>
        <p style="margin:0;color:#737373;font:400 13px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">Workspace ID: ${ev.workspaceId}</p>
      `,
      ctaLabel: 'Open Paper',
      ctaUrl: recordingUrl,
      footnote: 'If you did not expect this email, you can safely ignore it.',
    }),
    text: `Your Paper transcript is ready.\n\nMeeting ID: ${ev.meetingId}\nWorkspace ID: ${ev.workspaceId}\n\nOpen Paper: ${recordingUrl}`,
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
