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

export function createWorkerRegistry(deps: { redis: Redis }) {
  let running = true;

  async function loop(): Promise<void> {
    while (running) {
      const res = await deps.redis.brpop(QUEUE_KEYS[0], QUEUE_KEYS[1], QUEUE_KEYS[2], 5);
      if (!res) continue;
      const [, raw] = res;
      let payload: unknown;
      try {
        payload = JSON.parse(raw) as unknown;
      } catch {
        continue;
      }
      const parsed = parseDomainEvent(payload);
      if (!parsed.success) continue;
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
