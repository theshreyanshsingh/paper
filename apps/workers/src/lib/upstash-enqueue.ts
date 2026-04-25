import type { DomainEvent } from '@paper/shared';
import { Redis } from '@upstash/redis';
import type { PaperBindings } from '../types';

function queueKeyForEvent(t: string): `paper:queue:transcription` | `paper:queue:embedding` | `paper:queue:email` {
  if (t === 'transcription.queued' || t === 'recording.transcription.requested') {
    return 'paper:queue:transcription';
  }
  if (t === 'embedding.queued') {
    return 'paper:queue:embedding';
  }
  if (t === 'email.delivery.requested') {
    return 'paper:queue:email';
  }
  throw new Error(`unsupported event type: ${t}`);
}

/** LPUSH a domain event when Upstash is configured (else returns `configured: false`). */
export async function lpushDomainEvent(
  env: PaperBindings,
  ev: DomainEvent
): Promise<{ ok: boolean; configured: boolean; error?: string }> {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    return { ok: false, configured: false, error: 'Upstash not configured' };
  }
  try {
    const redis = new Redis({ url, token });
    const key = queueKeyForEvent(ev.type);
    await redis.lpush(key, JSON.stringify(ev));
    return { ok: true, configured: true };
  } catch (e) {
    return { ok: false, configured: true, error: String(e) };
  }
}
