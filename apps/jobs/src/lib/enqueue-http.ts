import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import type Redis from 'ioredis';
import { parseDomainEvent } from '@paper/shared';
import { sleep } from './http';
import { openRouterKeyEpochKey } from './openrouter-key';

/** Domain events are small JSON; embed events carry ≤64 KB segment text. */
const MAX_BODY_BYTES = 1_000_000;
const HEALTH_PING_TIMEOUT_MS = 2_000;
/**
 * Window in which an identical event is pushed only once. The Worker retries a timed-out
 * `/enqueue` with the byte-identical body, so dedupe on the whole serialized event (which includes
 * `idempotencyKey`; every Worker producer also stamps `occurredAt`): retries collapse, while a re-drive that
 * reuses a key (finalize `rec-tx-<id>`, part re-upload `rec-<id>-part-<n>`, re-embed within the
 * same second) still differs in `occurredAt` / text and goes through.
 */
const DEDUPE_TTL_SEC = 120;
/** Atomic "mark seen + push": a timed-out reply can never leave the marker set without the push. */
const PUSH_ONCE_LUA =
  "if redis.call('set', KEYS[1], '1', 'NX', 'EX', ARGV[2]) then redis.call('lpush', KEYS[2], ARGV[1]) return 1 end return 0";
/** Epochs only need to outlive the jobs key cache (60 s); keep them a while for slow restarts. */
const BYOK_EPOCH_TTL_SEC = 30 * 24 * 3600;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * `POST /enqueue` is reachable from the internet in production (the Worker calls it). Require the
 * shared internal secret so nobody else can push events (e.g. email sends) onto the queues.
 * Set `PAPER_ENQUEUE_ALLOW_UNAUTHENTICATED=1` only for local development.
 */
function isAuthorized(req: IncomingMessage): boolean {
  const secret = process.env.PAPER_INTERNAL_SECRET?.trim();
  if (!secret) {
    return process.env.PAPER_ENQUEUE_ALLOW_UNAUTHENTICATED === '1';
  }
  const got = req.headers['x-paper-internal'];
  return typeof got === 'string' && safeEqual(got, secret);
}

function queueKey(t: string): string {
  if (t === 'transcription.queued' || t === 'recording.transcription.requested' || t === 'recording.part.transcription.queued') {
    return 'paper:queue:transcription';
  }
  if (t === 'embedding.queued' || t === 'recording.embeddings.purge') {
    return 'paper:queue:embedding';
  }
  if (t === 'email.delivery.requested' || t === 'weekly.digest.batch' || t === 'weekly.digest.requested') {
    return 'paper:queue:email';
  }
  throw new Error(`unknown event type: ${t}`);
}

/**
 * `POST /byok/invalidate` `{ workspaceId }` (Worker, after a workspace OpenRouter key is set or
 * removed): bump the workspace's key epoch so every jobs process drops its cached key at once.
 */
async function handleByokInvalidate(req: IncomingMessage, res: ServerResponse, redis: Redis): Promise<void> {
  let workspaceId: unknown;
  try {
    workspaceId = (JSON.parse(await readBody(req)) as { workspaceId?: unknown } | null)?.workspaceId;
  } catch {
    workspaceId = undefined;
  }
  if (typeof workspaceId !== 'string' || workspaceId.length < 1 || workspaceId.length > 128) {
    res.writeHead(400);
    res.end('workspaceId required');
    return;
  }
  try {
    const key = openRouterKeyEpochKey(workspaceId);
    await redis.multi().incr(key).expire(key, BYOK_EPOCH_TTL_SEC).exec();
  } catch (err) {
    console.error('paper-jobs: byok invalidate failed', err);
    res.writeHead(503);
    res.end('redis unavailable');
    return;
  }
  console.log('paper-jobs: workspace OpenRouter key changed; cache invalidated', workspaceId);
  res.writeHead(204);
  res.end();
}

/**
 * `POST /enqueue` with a domain event JSON → Redis LPUSH (same queues as the BRPOP workers).
 * `redis` should fail fast (no offline queue): during an outage requests get a 503 instead of
 * hanging and being replayed after reconnect.
 */
export function startEnqueueHttpServer(port: number, redis: Redis): void {
  const srv = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') {
      const ok = await Promise.race([
        redis.ping().then(() => true),
        sleep(HEALTH_PING_TIMEOUT_MS).then(() => false),
      ]).catch(() => false);
      res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok }));
      return;
    }
    if (req.method !== 'POST' || (req.url !== '/enqueue' && req.url !== '/byok/invalidate')) {
      res.writeHead(404);
      res.end();
      return;
    }
    if (!isAuthorized(req)) {
      res.writeHead(401);
      res.end('unauthorized');
      return;
    }
    if (req.url === '/byok/invalidate') {
      await handleByokInvalidate(req, res, redis);
      return;
    }
    let raw: string;
    try {
      raw = await readBody(req);
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    let body: unknown;
    try {
      body = JSON.parse(raw) as unknown;
    } catch {
      res.writeHead(400);
      res.end('invalid json');
      return;
    }
    const parsed = parseDomainEvent(body);
    if (!parsed.success) {
      res.writeHead(400);
      res.end('invalid domain event');
      return;
    }
    const ev = parsed.data;
    let pushed = true;
    try {
      const queue = queueKey(ev.type);
      const serialized = JSON.stringify(ev);
      if (ev.idempotencyKey) {
        const seenKey = `paper:enqueue:seen:${createHash('sha256').update(serialized).digest('hex')}`;
        pushed = (await redis.eval(PUSH_ONCE_LUA, 2, seenKey, queue, serialized, String(DEDUPE_TTL_SEC))) === 1;
      } else {
        await redis.lpush(queue, serialized);
      }
    } catch (err) {
      console.error('paper-jobs: enqueue LPUSH failed', err);
      res.writeHead(503);
      res.end('redis unavailable');
      return;
    }
    console.log(
      pushed
        ? `paper-jobs: enqueued ${ev.type} → ${queueKey(ev.type)}`
        : `paper-jobs: duplicate ${ev.type} (${ev.idempotencyKey}) within ${DEDUPE_TTL_SEC}s; not re-queued`
    );
    res.writeHead(202);
    res.end(pushed ? 'ok' : 'duplicate');
  });
  srv.on('error', (err) => {
    console.error(`paper-jobs: enqueue HTTP failed to listen on :${port}`, err);
  });
  srv.listen(port, '0.0.0.0', () => {
    console.log(`paper-jobs: enqueue HTTP on :${port} POST /enqueue`);
  });
}
