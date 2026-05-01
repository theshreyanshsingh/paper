import Redis from 'ioredis';
import { createWorkerRegistry } from './create-worker-registry';
import { startEnqueueHttpServer } from './lib/enqueue-http';
import { explainRedisUrlIfLikelyMalformed } from './lib/redis-url';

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
  const blockingRedis = redis.duplicate();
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

  const enqueuePort = process.env.PAPER_ENQUEUE_HTTP_PORT;
  if (enqueuePort) {
    const p = Number(enqueuePort);
    if (Number.isFinite(p) && p > 0) {
      startEnqueueHttpServer(p, redis);
    }
  }
  const registry = createWorkerRegistry({ redis, blockingRedis });
  await registry.start();
  const shutdown = async () => {
    await registry.stop();
    blockingRedis.disconnect();
    await redis.quit();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  // eslint-disable-next-line no-console
  console.log('paper-jobs: workers online (Redis', redisUrl.replace(/:[^:@/]+@/g, ':***@'), ')');
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
