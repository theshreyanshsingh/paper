import type Redis from 'ioredis';
import {
  weeklyDigestClaimSchema,
  type WeeklyDigestBatchEvent,
  type WeeklyDigestPayload,
  type WeeklyDigestRequestedEvent,
} from '@paper/shared';
import { deferError, errMessage, internalFetchOk, permanentError, retryableError } from '../lib/http';
import { sendResendEmail } from '../lib/resend';
import { buildWeekInReviewInput, generateWeekInReviewLlm, type WeekInReview } from '../lib/openrouter-weekly-digest';
import { resolveOpenRouterCredential, type OpenRouterCredential } from '../lib/openrouter-key';
import { factsFromSections, splitSummarySections } from '../lib/weekly-digest/summary-sections';
import { meetingDateLabel, renderWeeklyDigestEmail } from '../lib/weekly-digest/render';

/** The email queue (`QUEUE_KEYS` in create-worker-registry): fan-out lands behind other mail. */
const EMAIL_QUEUE = 'paper:queue:email';
/**
 * The rendered email per (user, week). A retry re-sends the byte-identical message (so Resend's
 * 24 h idempotency key returns the first result instead of mailing again) and never makes a second
 * LLM call for the same week.
 */
const RENDERED_TTL_SEC = 2 * 24 * 60 * 60;
const renderedKey = (userId: string, weekKey: string) => `paper:weekly-digest:email:${userId}:${weekKey}`;

type RenderedEmail = { to: string; subject: string; html: string; text: string; headers: Record<string, string> };

export type WeeklyDigestDeps = {
  redis: Pick<Redis, 'get' | 'set'>;
  /** Injected in tests; defaults to the OpenRouter call. */
  generateReview?: (input: string, credential: OpenRouterCredential) => Promise<WeekInReview | undefined>;
  /** Injected in tests; defaults to asking the Worker for the workspace's OpenRouter key. */
  resolveCredential?: (workspaceId: string) => Promise<OpenRouterCredential | null>;
};

/** Worker cron batch → one `weekly.digest.requested` per recipient (a single LPUSH). */
export async function processWeeklyDigestBatch(
  ev: WeeklyDigestBatchEvent,
  deps: { redis: Pick<Redis, 'lpush'> }
): Promise<void> {
  const occurredAt = new Date().toISOString();
  const events = ev.recipients.map((r) =>
    JSON.stringify({
      type: 'weekly.digest.requested',
      userId: r.userId,
      weekKey: r.weekKey,
      idempotencyKey: `weekly-digest-${r.userId}-${r.weekKey}`,
      occurredAt,
    })
  );
  if (events.length > 0) {
    await deps.redis.lpush(EMAIL_QUEUE, ...events);
  }
}

async function complete(
  key: { userId: string; weekKey: string },
  body: { outcome: 'sent' | 'skipped' | 'failed' | 'released'; resendMessageId?: string; error?: string }
): Promise<void> {
  await internalFetchOk('/v1/internal/weekly-digest/complete', { body: { ...key, ...body } });
}

/**
 * The workspace holding most of the given meetings (first seen wins a tie). The Worker lists only
 * meetings from workspaces the user is still a member of.
 */
export function digestWorkspaceId(meetings: readonly { workspaceId: string }[]): string | null {
  const counts = new Map<string, number>();
  let best: string | null = null;
  for (const m of meetings) {
    const n = (counts.get(m.workspaceId) ?? 0) + 1;
    counts.set(m.workspaceId, n);
    if (best === null || n > (counts.get(best) ?? 0)) best = m.workspaceId;
  }
  return best;
}

async function renderOnce(digest: WeeklyDigestPayload, deps: WeeklyDigestDeps): Promise<RenderedEmail> {
  const cacheKey = renderedKey(digest.userId, digest.weekKey);
  const cached = await deps.redis.get(cacheKey).catch(() => null);
  if (cached) {
    try {
      return JSON.parse(cached) as RenderedEmail;
    } catch {
      // fall through and render again
    }
  }

  const parsed = digest.meetings.map((meeting) => {
    const sections = splitSummarySections(meeting.summaryMarkdown ?? '');
    return { meeting, sections, ...factsFromSections(sections) };
  });

  // AI part: one call, only from stored summaries; any failure leaves it out of the email. It runs
  // on one workspace's key (its own key when it has one, never the platform key then; otherwise the
  // platform key): the workspace holding most of the summarized meetings. Only that workspace's
  // meetings are sent, so no workspace's notes go through another workspace's key. The email itself
  // still lists every meeting.
  let review: WeekInReview | null = null;
  const workspaceId = digestWorkspaceId(digest.meetings.filter((m) => m.summaryMarkdown));
  if (workspaceId) {
    try {
      const input = buildWeekInReviewInput(
        parsed
          .filter((p) => p.meeting.workspaceId === workspaceId)
          .map((p) => ({
            title: p.meeting.title,
            dateLabel: meetingDateLabel(p.meeting.recordedAt, digest.timeZone),
            sections: p.sections,
            actions: p.actions,
            decisions: p.decisions,
          }))
      );
      const credential = await (deps.resolveCredential ?? resolveOpenRouterCredential)(workspaceId);
      if (credential) {
        review = (await (deps.generateReview ?? generateWeekInReviewLlm)(input, credential)) ?? null;
      }
    } catch (e) {
      console.warn('[weekly-digest] week in review failed; sending the factual digest', digest.userId, errMessage(e));
    }
  }

  const { subject, html, text } = renderWeeklyDigestEmail({
    digest,
    entries: parsed.map(({ meeting, gist, actions, decisions }) => ({ meeting, gist, actions, decisions })),
    review,
  });
  const email: RenderedEmail = {
    to: digest.user.email,
    subject,
    html,
    text,
    headers: {
      'List-Unsubscribe': `<${digest.oneClickUnsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
  await deps.redis
    .set(cacheKey, JSON.stringify(email), 'EX', RENDERED_TTL_SEC)
    .catch((e: unknown) => console.warn('[weekly-digest] could not cache rendered email', errMessage(e)));
  return email;
}

/**
 * Build and send one user's digest. The Worker claim is the idempotency gate: only the holder of
 * the (user, week) lease sends, and a week marked sent/skipped is never sent again.
 */
export async function processWeeklyDigest(ev: WeeklyDigestRequestedEvent, deps: WeeklyDigestDeps): Promise<void> {
  const key = { userId: ev.userId, weekKey: ev.weekKey };
  const res = await internalFetchOk('/v1/internal/weekly-digest/claim', { body: key });
  const parsed = weeklyDigestClaimSchema.safeParse(await res.json());
  if (!parsed.success) {
    throw permanentError('weekly digest claim: unexpected response from the Worker');
  }
  const claim = parsed.data;
  if (claim.state === 'busy') {
    throw deferError(`weekly digest ${key.weekKey} for ${key.userId} is held by another job`, claim.retryAfterSec * 1000);
  }
  if (claim.state !== 'ok') {
    console.log('[weekly-digest] nothing to send', key.userId, key.weekKey, claim.state === 'done' ? claim.status : claim.reason);
    return;
  }

  const email = await renderOnce(claim.digest, deps);
  let sent: Awaited<ReturnType<typeof sendResendEmail>>;
  try {
    sent = await sendResendEmail({ ...email, idempotencyKey: `weekly-digest-${key.userId}-${key.weekKey}` });
  } catch (e) {
    const status = (e as { status?: unknown }).status;
    if (status === 409) {
      // Resend already has a request under this idempotency key: an earlier attempt went out.
      await complete(key, { outcome: 'sent', error: 'resend idempotency conflict (already sent)' });
      return;
    }
    const permanent = typeof status === 'number' && status >= 400 && status < 500 && status !== 429;
    await complete(key, { outcome: permanent ? 'failed' : 'released', error: errMessage(e) }).catch((err: unknown) =>
      console.warn('[weekly-digest] could not record send failure', errMessage(err))
    );
    throw permanent ? permanentError(`weekly digest: ${errMessage(e)}`) : retryableError(`weekly digest: ${errMessage(e)}`);
  }
  if ('skipped' in sent) {
    await complete(key, { outcome: 'skipped', error: 'RESEND_API_KEY not set' });
    return;
  }
  await complete(key, { outcome: 'sent', resendMessageId: sent.id });
  console.log('[weekly-digest] sent', key.userId, key.weekKey, sent.id);
}
