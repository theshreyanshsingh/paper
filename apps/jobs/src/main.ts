import Redis from 'ioredis';
import { createWorkerRegistry } from './create-worker-registry';
import { startEnqueueHttpServer } from './lib/enqueue-http';

const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

export function createRedis(): Redis {
  return new Redis(redisUrl, { maxRetriesPerRequest: null });
}

async function main(): Promise<void> {
  const redis = createRedis();
  const enqueuePort = process.env.PAPER_ENQUEUE_HTTP_PORT;
  if (enqueuePort) {
    const p = Number(enqueuePort);
    if (Number.isFinite(p) && p > 0) {
      startEnqueueHttpServer(p, redis);
    }
  }
  const registry = createWorkerRegistry({ redis });
  await registry.start();
  const shutdown = async () => {
    await registry.stop();
    await redis.quit();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  // eslint-disable-next-line no-console
  console.log('paper-jobs: workers online (Redis', redisUrl, ')');
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
