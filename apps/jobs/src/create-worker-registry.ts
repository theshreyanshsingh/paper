import type Redis from 'ioredis';
import { processEmbedMessage } from './consumers/embed-chunk';
import { processSttMessage } from './consumers/stt-chunk';
import { processRecordingTranscription } from './consumers/recording-stt';
import { processEmailDelivery } from './consumers/email-delivery';
import { parseDomainEvent } from '@paper/shared';

const QUEUE_KEYS = [
  'paper:queue:transcription',
  'paper:queue:embedding',
  'paper:queue:email',
] as const;

/** `blockingRedis` must be a dedicated client (e.g. `redis.duplicate()`) — BRPOP blocks the connection; do not share it with HTTP LPUSH. */
export function createWorkerRegistry(deps: { redis: Redis; blockingRedis: Redis }) {
  let running = true;

  async function loop(): Promise<void> {
    while (running) {
      try {
        const res = await deps.blockingRedis.brpop(QUEUE_KEYS[0], QUEUE_KEYS[1], QUEUE_KEYS[2], 5);
        if (!res) continue;
        const [key, raw] = res;
        // eslint-disable-next-line no-console
        console.log(`paper-jobs: dequeued from ${key}`);
        let payload: unknown;
        try {
          payload = JSON.parse(raw) as unknown;
        } catch {
          // eslint-disable-next-line no-console
          console.warn('[paper-jobs] non-JSON queue payload, dropping');
          continue;
        }
        const parsed = parseDomainEvent(payload);
        if (!parsed.success) {
          // eslint-disable-next-line no-console
          console.warn('[paper-jobs] invalid domain event, dropping');
          continue;
        }
        const ev = parsed.data;
        switch (ev.type) {
          case 'transcription.queued':
            await processSttMessage(ev, { redis: deps.redis });
            break;
          case 'recording.transcription.requested':
            await processRecordingTranscription(ev, { redis: deps.redis });
            break;
          case 'embedding.queued':
            await processEmbedMessage(ev);
            break;
          case 'email.delivery.requested':
            await processEmailDelivery(ev);
            break;
          default:
            break;
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[paper-jobs] worker loop error', err);
      }
    }
  }

  return {
    start: async () => {
      void loop();
    },
    stop: async () => {
      running = false;
    },
  };
}
