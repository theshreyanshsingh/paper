import { renderPaperEmail } from '@paper/shared';
import { sendResendEmail } from './resend';
import type { PaperBindings } from '../types';

function appBaseUrl(env: PaperBindings): string {
  return (env.PAPER_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

/**
 * Notifies the recording owner (once) that the transcript and AI summary are available.
 * Idempotent: skips if `summary_email_sent_at` is already set. Does nothing unless the recording
 * is `ready` with a transcript (a late call from a merge that a Regenerate replaced finds it
 * `processing` with the transcript cleared).
 */
export async function sendRecordingSummaryReadyEmail(
  env: PaperBindings,
  input: { recordingId: string }
): Promise<
  | { ok: true; skipped: true; reason: 'already_sent' | 'no_resend' | 'not_ready' }
  | { ok: true; sent: true }
  | { ok: false; error: string }
> {
  if (!env.DB) {
    return { ok: false, error: 'D1 not bound' };
  }
  const row = await env.DB.prepare(
    `SELECT r.id, r.workspace_id, r.user_id, r.title, r.status, r.summary_email_sent_at,
            r.transcript_markdown IS NOT NULL AS has_transcript, u.email AS user_email
     FROM recordings r JOIN users u ON u.id = r.user_id WHERE r.id = ?1`
  )
    .bind(input.recordingId)
    .first<{
      id: string;
      workspace_id: string;
      user_id: string;
      title: string | null;
      status: string;
      summary_email_sent_at: number | null;
      has_transcript: number;
      user_email: string;
    }>();
  if (!row) {
    return { ok: false, error: 'Not found' };
  }
  if (row.status !== 'ready' || !row.has_transcript) {
    return { ok: true, skipped: true, reason: 'not_ready' };
  }
  if (row.summary_email_sent_at != null && row.summary_email_sent_at > 0) {
    return { ok: true, skipped: true, reason: 'already_sent' };
  }
  if (!env.RESEND_API_KEY) {
    return { ok: true, skipped: true, reason: 'no_resend' };
  }

  const recTitle = row.title && row.title.trim().length > 0 ? row.title.trim() : 'Your meeting';
  const recUrl = `${appBaseUrl(env)}/w/${encodeURIComponent(row.workspace_id)}/recordings/${encodeURIComponent(row.id)}`;
  const subject = 'Your meeting summary is ready';
  const html = renderPaperEmail({
    title: 'Summary and transcript are ready',
    intro: `We finished preparing the AI summary and transcript for "${recTitle}". Open Paper to read them.`,
    ctaLabel: 'View summary',
    ctaUrl: recUrl,
    footnote: 'You can also find this in your Paper workspace at any time.',
  });
  const text = `Your AI summary and transcript for "${recTitle}" are ready.\n\nOpen in Paper: ${recUrl}\n`;
  const now = Math.floor(Date.now() / 1000);
  const idempotencyKey = `summary-ready-email-${row.id}`;

  try {
    const sent = await sendResendEmail(env, {
      to: row.user_email,
      subject,
      html,
      text,
      idempotencyKey,
    });
    if ('skipped' in sent && sent.skipped) {
      return { ok: true, skipped: true, reason: 'no_resend' };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  await env.DB.prepare('UPDATE recordings SET summary_email_sent_at = ?1, updated_at = ?1 WHERE id = ?2')
    .bind(now, row.id)
    .run();
  return { ok: true, sent: true };
}
