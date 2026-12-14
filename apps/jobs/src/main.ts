import Redis from 'ioredis';
import { createWorkerRegistry } from './create-worker-registry';
import { startEnqueueHttpServer } from './lib/enqueue-http';
import { explainRedisUrlIfLikelyMalformed } from './lib/redis-url';
import { useRedisForOpenRouterKeyEpochs } from './lib/openrouter-key';

/**
 * Safety net: no outbound request may hang a worker loop forever. Calls that pass their own
 * `signal` (STT, internal API) keep it; everything else gets a 5-minute ceiling.
 */
const DEFAULT_FETCH_TIMEOUT_MS = 5 * 60_000;
const nativeFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
  nativeFetch(input, init?.signal ? init : { ...init, signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS) })) as typeof fetch;

const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

export function createRedis(): Redis {
  return new Redis(redisUrl, { maxRetriesPerRequest: null });
}

async function main(): Promise<void> {
  const hint = explainRedisUrlIfLikelyMalformed(redisUrl);
  if (hint) {
    console.error('[paper-jobs]', hint);
    console.error('[paper-jobs] Current REDIS_URL (redacted):', redisUrl.replace(/:[^:@/]+@/g, ':***@'));
    throw new Error('Invalid REDIS_URL shape');
  }

  const redis = createRedis();
  try {
    await redis.ping();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/WRONGPASS|invalid username-password/i.test(msg)) {
      console.error(
        '[paper-jobs] Redis auth failed (WRONGPASS). Check REDIS_URL: use redis://:password@host for default user, or redis://user:pass@host for ACL. Encode special characters in user/pass ( @ → %40 ).',
      );
    } else {
      console.error(
        '[paper-jobs] Redis PING failed — host unreachable, firewall on 6379, wrong TLS (try rediss://), or bad credentials.',
        err
      );
    }
    throw err;
  }

  /**
   * `PAPER_JOBS_CONCURRENCY` — number of concurrent BRPOP loops (each holds one blocking Redis
   * connection). Defaults to 4: enough to parallelize part-STT for long meetings without
   * starving a 4 GB host. Each loop's peak working set is one R2 chunk buffer + STT API state.
   */
  const rawConcurrency = Number(process.env.PAPER_JOBS_CONCURRENCY ?? 4);
  const concurrency = Math.max(
    1,
    Math.min(16, Number.isFinite(rawConcurrency) ? Math.floor(rawConcurrency) : 4)
  );
  const blockingClients = Array.from({ length: concurrency }, () => redis.duplicate());

  /**
   * The HTTP sidecar gets its own fail-fast client: with the workers' `maxRetriesPerRequest: null`
   * + offline queue, `/enqueue` and `/healthz` would hang during a Redis outage and every buffered
   * LPUSH would replay after reconnect (duplicating events the Worker already retried).
   */
  let httpRedis: Redis | undefined;
  const enqueuePort = process.env.PAPER_ENQUEUE_HTTP_PORT;
  if (enqueuePort) {
    const p = Number(enqueuePort);
    if (Number.isFinite(p) && p > 0) {
      const client = new Redis(redisUrl, { enableOfflineQueue: false, maxRetriesPerRequest: 1, commandTimeout: 5_000 });
      httpRedis = client;
      // No offline queue: wait (bounded) until connected so the first requests don't all 503.
      await new Promise<void>((resolve) => {
        if (client.status === 'ready') return resolve();
        const t = setTimeout(resolve, 10_000);
        client.once('ready', () => {
          clearTimeout(t);
          resolve();
        });
      });
      startEnqueueHttpServer(p, client);
    }
  }
  // Workspace OpenRouter keys are cached briefly; the Worker bumps a Redis epoch when one changes.
  useRedisForOpenRouterKeyEpochs(redis);
  const registry = createWorkerRegistry({ redis, blockingClients });
  await registry.start();
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('paper-jobs: shutting down (waiting for in-flight jobs)');
    await registry.stop();
    for (const client of blockingClients) {
      client.disconnect();
    }
    httpRedis?.disconnect();
    await redis.quit();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  process.on('unhandledRejection', (reason) => {
    console.error('[paper-jobs] unhandledRejection', reason);
  });
  console.log(
    'paper-jobs: workers online',
    `concurrency=${concurrency}`,
    '(Redis',
    redisUrl.replace(/:[^:@/]+@/g, ':***@'),
    ')'
  );
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
