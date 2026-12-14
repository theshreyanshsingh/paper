import { renderPaperEmail } from '@paper/shared';
import { sendResendEmail } from './resend';
import { tryGrantShareForParticipantEmail } from './sync-participant-shares';
import type { PaperBindings } from '../types';

function appBaseUrl(env: PaperBindings): string {
  return (env.PAPER_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

/**
 * After the meeting is `ready`, email each listed participant once, and add `recording_shares`
 * rows for teammates who already belong to the workspace. Does nothing unless the recording is
 * `ready` with a transcript (a late call from a merge that a Regenerate replaced finds it
 * `processing` with the transcript cleared).
 */
export async function notifyRecordingParticipants(
  env: PaperBindings,
  input: { recordingId: string }
): Promise<{ ok: true; skipped?: 'not_ready' } | { ok: false; error: string }> {
  if (!env.DB) {
    return { ok: false, error: 'D1 not bound' };
  }
  const rec = await env.DB.prepare(
    `SELECT r.id, r.workspace_id, r.user_id, r.title, r.status,
            r.transcript_markdown IS NOT NULL AS has_transcript,
            u.email AS owner_email, u.name AS owner_name
     FROM recordings r
     JOIN users u ON u.id = r.user_id
     WHERE r.id = ?1`
  )
    .bind(input.recordingId)
    .first<{
      id: string;
      workspace_id: string;
      user_id: string;
      title: string | null;
      status: string;
      has_transcript: number;
      owner_email: string;
      owner_name: string | null;
    }>();
  if (!rec) {
    return { ok: false, error: 'Not found' };
  }
  if (rec.status !== 'ready' || !rec.has_transcript) {
    return { ok: true, skipped: 'not_ready' };
  }

  const invites = await env.DB.prepare(
    `SELECT id, email FROM recording_participant_invites
     WHERE recording_id = ?1 AND notify_sent_at IS NULL`
  )
    .bind(input.recordingId)
    .all<{ id: string; email: string }>();

  const list = invites.results ?? [];
  if (list.length === 0) {
    return { ok: true };
  }

  const ownerEmailLower = rec.owner_email.trim().toLowerCase();
  const senderLabel =
    rec.owner_name?.trim() ||
    rec.owner_email.split('@')[0] ||
    'A teammate';
  const displayTitle =
    rec.title && rec.title.trim().length > 0 ? rec.title.trim() : 'Untitled meeting';
  const summaryUrl = `${appBaseUrl(env)}/w/${encodeURIComponent(rec.workspace_id)}/recordings/${encodeURIComponent(rec.id)}`;
  const now = Math.floor(Date.now() / 1000);

  for (const inv of list) {
    const emailLower = inv.email.trim().toLowerCase();
    if (!emailLower || emailLower === ownerEmailLower) {
      await env.DB.prepare('UPDATE recording_participant_invites SET notify_sent_at = ?1 WHERE id = ?2')
        .bind(now, inv.id)
        .run();
      continue;
    }

    await tryGrantShareForParticipantEmail(env.DB, {
      workspaceId: rec.workspace_id,
      recordingId: rec.id,
      ownerUserId: rec.user_id,
      participantEmailLower: emailLower,
      nowSec: now,
    });

    if (!env.RESEND_API_KEY) {
      await env.DB.prepare('UPDATE recording_participant_invites SET notify_sent_at = ?1 WHERE id = ?2')
        .bind(now, inv.id)
        .run();
      continue;
    }

    const subject = `${senderLabel} shared a meeting summary with you`;
    const html = renderPaperEmail({
      title: `${senderLabel} shared a meeting summary`,
      intro: `${senderLabel} listed you as a participant and wants you to see the AI summary and transcript for "${displayTitle}" in Paper.`,
      ctaLabel: 'View summary',
      ctaUrl: summaryUrl,
      footnote:
        'You are receiving this because your address was added when a colleague saved a meeting in Paper. Open Paper with the same email to access shared content in your workspace.',
    });
    const text = `${senderLabel} shared a meeting summary for "${displayTitle}".\n\nOpen in Paper: ${summaryUrl}\n`;

    try {
      await sendResendEmail(env, {
        to: inv.email.trim(),
        subject,
        html,
        text,
        idempotencyKey: `participant-meeting-summary-${rec.id}-${emailLower}`,
      });
      await env.DB.prepare('UPDATE recording_participant_invites SET notify_sent_at = ?1 WHERE id = ?2')
        .bind(now, inv.id)
        .run();
    } catch (e) {
      console.warn(
        '[participant-notify] send failed',
        inv.email,
        e instanceof Error ? e.message : String(e)
      );
    }
  }

  return { ok: true };
}
