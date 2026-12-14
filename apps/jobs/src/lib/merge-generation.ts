import type Redis from 'ioredis';

/**
 * Merge generation per recording (Redis counter). Bumped when a merge replaces the segments and
 * when the recording is deleted; embed events carry the generation that produced them, so queued
 * events from an older merge can't write vectors for segments that no longer exist.
 */
export const mergeGenerationKey = (recordingId: string) => `paper:merge:gen:${recordingId}`;

/** Postgres `embed_chunks.meeting_id` used for a recording's vectors. */
export const recordingVectorMeetingId = (recordingId: string) => `rec:${recordingId}`;

/** `rec:<id>` → `<id>`; `null` for regular meetings. */
export function recordingIdFromVectorMeetingId(meetingId: string): string | null {
  return meetingId.startsWith('rec:') ? meetingId.slice(4) || null : null;
}

const GENERATION_TTL_SEC = 30 * 24 * 3600;

export async function bumpMergeGeneration(redis: Redis, recordingId: string): Promise<number> {
  const key = mergeGenerationKey(recordingId);
  const gen = await redis.incr(key);
  await redis.expire(key, GENERATION_TTL_SEC).catch(() => 0);
  return gen;
}

export async function currentMergeGeneration(redis: Redis, recordingId: string): Promise<number> {
  const n = Number((await redis.get(mergeGenerationKey(recordingId))) ?? 0);
  return Number.isFinite(n) ? n : 0;
}
