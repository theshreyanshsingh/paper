import type { RecordingEmbeddingsPurgeEvent } from '@paper/shared';
import type Redis from 'ioredis';
import { bumpMergeGeneration, recordingVectorMeetingId } from '../lib/merge-generation';
import { deleteEmbeddingsForMeeting } from '../repositories/vectors';

/**
 * Recording deleted: drop its vectors. The generation bump comes first so embed events still
 * queued (or in flight) for it are dropped / clean up after themselves instead of re-inserting.
 */
export async function processRecordingEmbeddingsPurge(
  ev: RecordingEmbeddingsPurgeEvent,
  ctx: { redis: Redis }
): Promise<void> {
  await bumpMergeGeneration(ctx.redis, ev.recordingId);
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log('[embed-purge] skip (no DATABASE_URL for pgvector)', ev.recordingId);
    return;
  }
  const n = await deleteEmbeddingsForMeeting({ databaseUrl: url, meetingId: recordingVectorMeetingId(ev.recordingId) });
  console.log('[embed-purge] removed vectors for deleted recording', ev.recordingId, n);
}
