import { createServer, type IncomingMessage } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type Redis from 'ioredis';
import { parseDomainEvent } from '@paper/shared';

/** Domain events are small JSON; embed events carry ≤64 KB segment text. */
const MAX_BODY_BYTES = 1_000_000;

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
  if (t === 'embedding.queued') {
    return 'paper:queue:embedding';
  }
  if (t === 'email.delivery.requested') {
    return 'paper:queue:email';
  }
  throw new Error(`unknown event type: ${t}`);
}

/** Dev/local: `POST /enqueue` with a domain event JSON → Redis LPUSH (same queues as the BRPOP workers). */
export function startEnqueueHttpServer(port: number, redis: Redis): void {
  const srv = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') {
      const ok = await redis.ping().then(() => true).catch(() => false);
      res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok }));
      return;
    }
    if (req.method !== 'POST' || req.url !== '/enqueue') {
      res.writeHead(404);
      res.end();
      return;
    }
    if (!isAuthorized(req)) {
      res.writeHead(401);
      res.end('unauthorized');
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
    try {
      await redis.lpush(queueKey(ev.type), JSON.stringify(ev));
    } catch (err) {
      console.error('paper-jobs: enqueue LPUSH failed', err);
      res.writeHead(503);
      res.end('redis unavailable');
      return;
    }
    console.log(`paper-jobs: enqueued ${ev.type} → ${queueKey(ev.type)}`);
    res.writeHead(202);
    res.end('ok');
  });
  srv.on('error', (err) => {
    console.error(`paper-jobs: enqueue HTTP failed to listen on :${port}`, err);
  });
  srv.listen(port, '0.0.0.0', () => {
    console.log(`paper-jobs: enqueue HTTP on :${port} POST /enqueue`);
  });
}
