import { createServer, type IncomingMessage } from 'node:http';
import type Redis from 'ioredis';
import { parseDomainEvent } from '@paper/shared';

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c as Buffer));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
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
    if (req.method !== 'POST' || req.url !== '/enqueue') {
      res.writeHead(404);
      res.end();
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
    await redis.lpush(queueKey(ev.type), JSON.stringify(ev));
    // eslint-disable-next-line no-console
    console.log(`paper-jobs: enqueued ${ev.type} → ${queueKey(ev.type)}`);
    res.writeHead(202);
    res.end('ok');
  });
  srv.on('error', (err) => {
    // eslint-disable-next-line no-console
    console.error(`paper-jobs: enqueue HTTP failed to listen on :${port}`, err);
  });
  srv.listen(port, '0.0.0.0', () => {
    // eslint-disable-next-line no-console
    console.log(`paper-jobs: enqueue HTTP on :${port} POST /enqueue`);
  });
}
