import type Redis from 'ioredis';
import { processEmbedMessage } from './consumers/embed-chunk';
import { processSttMessage } from './consumers/stt-chunk';
import { processRecordingTranscription } from './consumers/recording-stt';
import { processRecordingPartTranscription } from './consumers/recording-part-stt';
import { processEmailDelivery } from './consumers/email-delivery';
import { parseDomainEvent } from '@paper/shared';

const QUEUE_KEYS = [
  'paper:queue:transcription',
  'paper:queue:embedding',
  'paper:queue:email',
] as const;

/**
 * Each loop owns one dedicated blocking Redis client (BRPOP blocks the connection — must not be
 * shared with HTTP LPUSH or other loops). Concurrency is set by the caller (default 4) and keeps
 * peak memory bounded on small hosts: per part-STT job ≈ one R2 chunk buffer + STT API state.
 */
export function createWorkerRegistry(deps: { redis: Redis; blockingClients: Redis[] }) {
  let running = true;

  async function loop(blockingRedis: Redis, loopId: number): Promise<void> {
    while (running) {
      try {
        const res = await blockingRedis.brpop(QUEUE_KEYS[0], QUEUE_KEYS[1], QUEUE_KEYS[2], 5);
        if (!res) continue;
        const [key, raw] = res;
        // eslint-disable-next-line no-console
        console.log(`paper-jobs[${loopId}]: dequeued from ${key}`);
        let payload: unknown;
        try {
          payload = JSON.parse(raw) as unknown;
        } catch {
          // eslint-disable-next-line no-console
          console.warn(`[paper-jobs][${loopId}] non-JSON queue payload, dropping`);
          continue;
        }
        const parsed = parseDomainEvent(payload);
        if (!parsed.success) {
          // eslint-disable-next-line no-console
          console.warn(`[paper-jobs][${loopId}] invalid domain event, dropping`);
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
          case 'recording.part.transcription.queued':
            await processRecordingPartTranscription(ev);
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
        console.error(`[paper-jobs][${loopId}] worker loop error`, err);
      }
    }
  }

  return {
    start: async () => {
      deps.blockingClients.forEach((client, idx) => {
        void loop(client, idx);
      });
    },
    stop: async () => {
      running = false;
    },
  };
}
