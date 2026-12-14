import { describe, expect, it, vi } from 'vitest';
import type Redis from 'ioredis';
import { createWorkerRegistry, DEAD_KEY, INFLIGHT_KEY } from './create-worker-registry';

function fakeRedis(inflight: Record<string, string>) {
  const pushed: Array<[string, string]> = [];
  const dead: string[] = [];
  const redis = {
    hgetall: vi.fn(async (k: string) => (k === INFLIGHT_KEY ? { ...inflight } : {})),
    hdel: vi.fn(async () => 1),
    rpush: vi.fn(async (q: string, v: string) => {
      pushed.push([q, v]);
      return 1;
    }),
    zrangebyscore: vi.fn(async () => []),
    multi: vi.fn(() => {
      const chain = {
        lpush: (k: string, v: string) => {
          if (k === DEAD_KEY) dead.push(v);
          return chain;
        },
        ltrim: () => chain,
        exec: async () => [],
      };
      return chain;
    }),
  };
  return { redis: redis as unknown as Redis, pushed, dead };
}

const orphan = (attempt: number) =>
  JSON.stringify({
    raw: JSON.stringify({
      type: 'embedding.queued',
      workspaceId: 'ws',
      meetingId: 'm',
      segmentId: 's',
      _attempt: attempt,
    }),
    queue: 'paper:queue:embedding',
    startedAt: 0,
  });

describe('orphan recovery', () => {
  it('re-queues an orphan with _attempt incremented', async () => {
    const { redis, pushed } = fakeRedis({ t1: orphan(2) });
    const reg = createWorkerRegistry({ redis, blockingClients: [] });
    await reg.start();
    await reg.stop(0);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]![0]).toBe('paper:queue:embedding');
    expect((JSON.parse(pushed[0]![1]) as { _attempt: number })._attempt).toBe(3);
  });

  it('dead-letters an orphan that already used its last attempt', async () => {
    const { redis, pushed, dead } = fakeRedis({ t1: orphan(5) });
    const reg = createWorkerRegistry({ redis, blockingClients: [] });
    await reg.start();
    await reg.stop(0);
    expect(pushed).toHaveLength(0);
    expect(dead).toHaveLength(1);
  });
});
