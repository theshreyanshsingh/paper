import type Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { processEmbedMessage } from './consumers/embed-chunk';
import { processSttMessage } from './consumers/stt-chunk';
import { processRecordingTranscription } from './consumers/recording-stt';
import { processRecordingPartTranscription } from './consumers/recording-part-stt';
import { processEmailDelivery } from './consumers/email-delivery';
import { processRecordingEmbeddingsPurge } from './consumers/recording-embeddings-purge';
import { processWeeklyDigest, processWeeklyDigestBatch } from './consumers/weekly-digest';
import { parseDomainEvent, type DomainEvent } from '@paper/shared';
import { backoffMs, errMessage, internalFetch, isDeferError, isPermanentError, permanentError, retryAfterOf, sleep } from './lib/http';
import { openRouterKeyFailureCode } from './lib/openrouter-key';

export const QUEUE_KEYS = [
  'paper:queue:transcription',
  'paper:queue:embedding',
  'paper:queue:email',
] as const;

/** ZSET of `{...event, _attempt, _queue}` scored by due time (ms). Promoted back to `_queue` when due. */
export const DELAYED_KEY = 'paper:queue:delayed';
/** LIST of events that exhausted retries or failed permanently (inspect / replay manually). */
export const DEAD_KEY = 'paper:queue:dead';
/** HASH token → `{ raw, queue, startedAt }` for events currently being processed (crash recovery). */
export const INFLIGHT_KEY = 'paper:queue:inflight';

const MAX_ATTEMPTS = (() => {
  const n = Number(process.env.PAPER_JOBS_MAX_ATTEMPTS ?? 6);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 6;
})();
/** In-flight entries older than this are assumed orphaned by a crashed process and re-queued. */
const INFLIGHT_STALE_MS = 45 * 60_000;
const DEAD_LIST_MAX = 5_000;

type Envelope = Record<string, unknown> & { _attempt?: number; _queue?: string; _lastError?: string };

function readAttempt(payload: unknown): number {
  const a = (payload as Envelope | null)?._attempt;
  return typeof a === 'number' && Number.isFinite(a) && a >= 0 ? Math.floor(a) : 0;
}

/**
 * Called once an event is moved to the dead-letter queue, so user-visible state does not stay
 * "processing" forever. A failure caused by the workspace's own OpenRouter key carries its reason
 * code, so the recording shows "your key was rejected" instead of a generic message.
 */
async function onDeadLetter(ev: DomainEvent, error: string, cause?: unknown): Promise<void> {
  if (ev.type === 'recording.transcription.requested') {
    const reason = openRouterKeyFailureCode(cause);
    try {
      const r = await internalFetch(
        '/v1/internal/recording/mark-failed',
        {
          method: 'POST',
          body: { recordingId: ev.recordingId, error: error.slice(0, 1_000), ...(reason ? { reason } : {}) },
        },
        { attempts: 3 }
      );
      if (!r.ok) {
        console.warn('[paper-jobs] mark-failed HTTP', r.status, (await r.text()).slice(0, 300));
      }
    } catch (e) {
      console.warn('[paper-jobs] mark-failed request failed', errMessage(e));
    }
  }
}

async function dispatch(ev: DomainEvent, redis: Redis, attempt: number): Promise<void> {
  switch (ev.type) {
    case 'transcription.queued':
      await processSttMessage(ev, { redis });
      return;
    case 'recording.transcription.requested':
      await processRecordingTranscription(ev, { redis, attempt });
      return;
    case 'recording.part.transcription.queued':
      await processRecordingPartTranscription(ev);
      return;
    case 'embedding.queued':
      await processEmbedMessage(ev, { redis });
      return;
    case 'recording.embeddings.purge':
      await processRecordingEmbeddingsPurge(ev, { redis });
      return;
    case 'email.delivery.requested':
      await processEmailDelivery(ev);
      return;
    case 'weekly.digest.batch':
      await processWeeklyDigestBatch(ev, { redis });
      return;
    case 'weekly.digest.requested':
      await processWeeklyDigest(ev, { redis });
      return;
    default:
      return;
  }
}

/**
 * Each loop owns one dedicated blocking Redis client (BRPOP blocks the connection — must not be
 * shared with HTTP LPUSH or other loops). Concurrency is set by the caller (default 4).
 *
 * Reliability model:
 * - A failed event is re-enqueued (via the delayed ZSET) with exponential backoff, up to
 *   `PAPER_JOBS_MAX_ATTEMPTS` (default 6). `PermanentError` skips straight to dead-letter.
 * - Events being processed are tracked in an in-flight hash; on startup, stale entries left by a
 *   crashed process are re-queued so a crash mid-STT does not lose the job.
 */
export function createWorkerRegistry(deps: { redis: Redis; blockingClients: Redis[] }) {
  let running = true;
  let inFlight = 0;
  /** This process's in-flight jobs (token → entry), re-queued immediately if shutdown times out. */
  const mine = new Map<string, { raw: string; queue: string }>();
  const loops: Promise<void>[] = [];
  let promoter: ReturnType<typeof setInterval> | undefined;

  async function scheduleRetry(queue: string, payload: Envelope, attempt: number, err: unknown): Promise<void> {
    const delay =
      retryAfterOf(err) != null
        ? Math.max(retryAfterOf(err)!, 1_000)
        : backoffMs(attempt, 5_000, 10 * 60_000);
    const member = JSON.stringify({
      ...payload,
      _attempt: attempt,
      _queue: queue,
      _lastError: errMessage(err).slice(0, 500),
      _retryId: randomUUID(),
    });
    await deps.redis.zadd(DELAYED_KEY, Date.now() + delay, member);
    if (isDeferError(err)) {
      console.log(`[paper-jobs] deferred ${String(payload.type)} ${Math.round(delay / 1000)}s: ${errMessage(err)}`);
      return;
    }
    console.warn(`[paper-jobs] retry ${attempt}/${MAX_ATTEMPTS - 1} in ${Math.round(delay / 1000)}s`, String(payload.type), errMessage(err).slice(0, 300));
  }

  async function deadLetter(queue: string, payload: Envelope, ev: DomainEvent | null, err: unknown): Promise<void> {
    const msg = errMessage(err);
    await deps.redis
      .multi()
      .lpush(DEAD_KEY, JSON.stringify({ ...payload, _queue: queue, _error: msg.slice(0, 2_000), _deadAt: new Date().toISOString() }))
      .ltrim(DEAD_KEY, 0, DEAD_LIST_MAX - 1)
      .exec();
    console.error('[paper-jobs] dead-lettered', String(payload.type), msg.slice(0, 500));
    if (ev) {
      await onDeadLetter(ev, msg, err);
    }
  }

  async function handle(queue: string, raw: string, loopId: number): Promise<void> {
    let payload: Envelope;
    try {
      payload = JSON.parse(raw) as Envelope;
    } catch {
      console.warn(`[paper-jobs][${loopId}] non-JSON queue payload, dropping`);
      return;
    }
    const parsed = parseDomainEvent(payload);
    if (!parsed.success) {
      console.warn(`[paper-jobs][${loopId}] invalid domain event, dead-lettering`);
      await deadLetter(queue, payload, null, permanentError('invalid domain event'));
      return;
    }
    const ev = parsed.data;
    const attempt = readAttempt(payload);
    const token = randomUUID();
    // Best effort: a Redis blip here must not lose the job we already popped.
    await deps.redis
      .hset(INFLIGHT_KEY, token, JSON.stringify({ raw, queue, startedAt: Date.now() }))
      .catch((e: unknown) => console.warn('[paper-jobs] inflight track failed', errMessage(e)));
    mine.set(token, { raw, queue });
    inFlight++;
    try {
      await dispatch(ev, deps.redis, attempt);
    } catch (err) {
      const next = isDeferError(err) ? attempt : attempt + 1;
      try {
        if (isPermanentError(err) || next >= MAX_ATTEMPTS) {
          await deadLetter(queue, payload, ev, err);
        } else {
          await scheduleRetry(queue, payload, next, err);
        }
      } catch (redisErr) {
        // Could not schedule the retry (Redis down): put the job back so it is not lost.
        console.error('[paper-jobs] could not schedule retry; re-queueing directly', errMessage(redisErr));
        await sleep(5_000);
        await deps.redis
          .rpush(queue, JSON.stringify({ ...payload, _attempt: next }))
          .catch((e: unknown) => console.error('[paper-jobs] job lost after Redis failure', String(payload.type), errMessage(e)));
      }
    } finally {
      inFlight--;
      mine.delete(token);
      await deps.redis.hdel(INFLIGHT_KEY, token).catch(() => 0);
    }
  }

  async function loop(blockingRedis: Redis, loopId: number): Promise<void> {
    while (running) {
      try {
        const res = await blockingRedis.brpop(QUEUE_KEYS[0], QUEUE_KEYS[1], QUEUE_KEYS[2], 5);
        if (!res) continue;
        const [key, raw] = res;
        console.log(`paper-jobs[${loopId}]: dequeued from ${key}`);
        await handle(key, raw, loopId);
      } catch (err) {
        console.error(`[paper-jobs][${loopId}] worker loop error`, err);
        await sleep(1_000);
      }
    }
  }

  /** Move due delayed retries back onto their queues. ZREM guards against double-promotion across processes. */
  async function promoteDue(): Promise<void> {
    const due = await deps.redis.zrangebyscore(DELAYED_KEY, '-inf', Date.now(), 'LIMIT', 0, 100);
    for (const member of due) {
      const removed = await deps.redis.zrem(DELAYED_KEY, member);
      if (removed !== 1) continue;
      let queue: string = QUEUE_KEYS[0];
      try {
        const p = JSON.parse(member) as Envelope;
        if (typeof p._queue === 'string' && (QUEUE_KEYS as readonly string[]).includes(p._queue)) {
          queue = p._queue;
        }
      } catch {
        continue;
      }
      // RPUSH: retries go to the consumer end so they are not starved behind a long backlog.
      await deps.redis.rpush(queue, member);
    }
  }

  /**
   * Put an orphaned job back, counting the lost run as an attempt so a job that keeps killing the
   * process (OOM restart, crash) ends up dead-lettered instead of looping forever.
   */
  async function requeueOrphan(queue: string, raw: string): Promise<void> {
    let payload: Envelope;
    try {
      payload = JSON.parse(raw) as Envelope;
    } catch {
      await deps.redis.rpush(queue, raw); // `handle` drops non-JSON payloads itself
      return;
    }
    const next = readAttempt(payload) + 1;
    const err = new Error('job was still running when its process died (orphaned in-flight entry)');
    if (next >= MAX_ATTEMPTS) {
      const parsed = parseDomainEvent(payload);
      await deadLetter(queue, payload, parsed.success ? parsed.data : null, err);
      return;
    }
    await deps.redis.rpush(queue, JSON.stringify({ ...payload, _attempt: next, _lastError: errMessage(err) }));
  }

  /** Re-queue in-flight entries orphaned by a crashed/killed process. */
  async function recoverOrphans(): Promise<void> {
    const all = await deps.redis.hgetall(INFLIGHT_KEY);
    let n = 0;
    for (const [token, v] of Object.entries(all)) {
      if (mine.has(token)) continue; // still running in this process
      try {
        const e = JSON.parse(v) as { raw: string; queue: string; startedAt: number };
        if (Date.now() - e.startedAt < INFLIGHT_STALE_MS) continue;
        if ((await deps.redis.hdel(INFLIGHT_KEY, token)) === 1) {
          await requeueOrphan(e.queue, e.raw);
          n++;
        }
      } catch {
        await deps.redis.hdel(INFLIGHT_KEY, token);
      }
    }
    if (n > 0) console.warn(`[paper-jobs] re-queued ${n} orphaned in-flight job(s)`);
  }

  return {
    start: async () => {
      await recoverOrphans().catch((e) => console.warn('[paper-jobs] orphan recovery failed', errMessage(e)));
      let ticks = 0;
      promoter = setInterval(() => {
        void promoteDue().catch((e) => console.warn('[paper-jobs] promote delayed failed', errMessage(e)));
        if (++ticks % 600 === 0) {
          void recoverOrphans().catch(() => undefined);
        }
      }, 2_000);
      deps.blockingClients.forEach((client, idx) => {
        loops.push(loop(client, idx));
      });
    },
    /** Stop taking new jobs and wait (bounded) for in-flight ones to finish. */
    stop: async (graceMs = 60_000) => {
      running = false;
      if (promoter) clearInterval(promoter);
      const deadline = Date.now() + graceMs;
      while (inFlight > 0 && Date.now() < deadline) {
        await sleep(250);
      }
      if (inFlight > 0) {
        console.warn(`[paper-jobs] shutdown with ${inFlight} job(s) still running; re-queueing them`);
        for (const [token, e] of mine) {
          if ((await deps.redis.hdel(INFLIGHT_KEY, token).catch(() => 0)) === 1) {
            await deps.redis.rpush(e.queue, e.raw).catch(() => 0);
          }
        }
      }
    },
  };
}
