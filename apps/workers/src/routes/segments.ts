import { Hono } from 'hono';
import { z } from 'zod';
import { embedEventSchema } from '@paper/shared';
import { lpushDomainEvent } from '../lib/enqueue-via-http';
import { requireInternal } from '../middleware/internal-auth';
import type { PaperBindings } from '../types';

const bodySchema = z.object({
  text: z.string().min(1).max(64_000),
  startMs: z.number().int(),
  endMs: z.number().int(),
  speakerLabel: z.string().max(256).optional(),
});

const bulkBodySchema = z.object({
  segments: z.array(bodySchema).min(1).max(500),
  /** First batch of a (re-)merge: delete existing segments + translations in the same transaction. */
  replace: z.boolean().optional(),
});

async function readJson(c: { req: { json: () => Promise<unknown> } }): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    return { ok: true, value: await c.req.json() };
  } catch {
    return { ok: false };
  }
}

const patchBodySchema = z.object({
  text: z.string().min(1).max(64_000),
});

const segments = new Hono<{ Bindings: PaperBindings }>();

segments.post('/workspaces/:ws/meetings/:m/segments', requireInternal, async (c) => {
  const workspaceId = c.req.param('ws');
  const meetingId = c.req.param('m');
  const body = await readJson(c);
  if (!body.ok) {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const raw: unknown = body.value;
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  const { text, startMs, endMs, speakerLabel } = parsed.data;

  const m = await c.env.DB.prepare(
    'SELECT id FROM meetings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(meetingId, workspaceId)
    .first<{ id: string }>();
  if (!m) {
    return c.json({ error: 'Meeting not found for workspace' }, 404);
  }

  const row = await c.env.DB.prepare(
    'SELECT COALESCE(MAX(sequence), -1) as n FROM transcript_segments WHERE meeting_id = ?1'
  )
    .bind(meetingId)
    .first<{ n: number }>();
  const nextSeq = (row?.n ?? -1) + 1;
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);

  await c.env.DB.prepare(
    `INSERT INTO transcript_segments
      (id, meeting_id, sequence, start_ms, end_ms, text, speaker_label, stt_model, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pipe', ?8)`
  )
    .bind(id, meetingId, nextSeq, startMs, endMs, text, speakerLabel ?? null, now)
    .run();

  return c.json({ id, sequence: nextSeq, text, startMs, endMs });
});

/**
 * Jobs: bulk insert transcript segments for a finished recording. One D1 batch transaction
 * (atomic, ≤1 000 rows). Used by the merge consumer to write capped segments in a single round
 * trip instead of fanning out per-segment HTTP POSTs.
 */
segments.post('/workspaces/:ws/recordings/:rid/segments-bulk', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const workspaceId = c.req.param('ws');
  const recordingId = c.req.param('rid');
  const body = await readJson(c);
  if (!body.ok) {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const raw: unknown = body.value;
  const parsed = bulkBodySchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }

  const r = await c.env.DB.prepare(
    'SELECT id FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(recordingId, workspaceId)
    .first<{ id: string }>();
  if (!r) {
    return c.json({ error: 'Recording not found for workspace' }, 404);
  }

  const replace = parsed.data.replace === true;
  const row = replace
    ? null
    : await c.env.DB.prepare(
        'SELECT COALESCE(MAX(sequence), -1) as n FROM recording_transcript_segments WHERE recording_id = ?1'
      )
        .bind(recordingId)
        .first<{ n: number }>();
  const startSeq = (row?.n ?? -1) + 1;
  const now = Math.floor(Date.now() / 1000);

  const records = parsed.data.segments.map((s, i) => ({
    id: crypto.randomUUID(),
    sequence: startSeq + i,
    startMs: s.startMs,
    endMs: s.endMs,
    text: s.text,
    speakerLabel: s.speakerLabel ?? null,
  }));

  const statements = records.map((rec) =>
    c.env.DB!.prepare(
      `INSERT INTO recording_transcript_segments
        (id, recording_id, sequence, start_ms, end_ms, text, speaker_label, stt_model, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pipe', ?8)`
    ).bind(rec.id, recordingId, rec.sequence, rec.startMs, rec.endMs, rec.text, rec.speakerLabel, now)
  );

  const prelude = replace
    ? [
        c.env.DB.prepare('DELETE FROM recording_transcript_segments WHERE recording_id = ?1').bind(recordingId),
        c.env.DB.prepare('DELETE FROM recording_language_variants WHERE recording_id = ?1').bind(recordingId),
      ]
    : [];
  await c.env.DB.batch([...prelude, ...statements]);

  return c.json({
    segments: records.map((rec) => ({
      id: rec.id,
      sequence: rec.sequence,
      text: rec.text,
      startMs: rec.startMs,
      endMs: rec.endMs,
    })),
  });
});

/** STT / jobs: append a transcript segment for a finished recording. */
segments.post('/workspaces/:ws/recordings/:rid/segments', requireInternal, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const workspaceId = c.req.param('ws');
  const recordingId = c.req.param('rid');
  const body = await readJson(c);
  if (!body.ok) {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const raw: unknown = body.value;
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }
  const { text, startMs, endMs, speakerLabel } = parsed.data;

  const r = await c.env.DB.prepare(
    'SELECT id FROM recordings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(recordingId, workspaceId)
    .first<{ id: string }>();
  if (!r) {
    return c.json({ error: 'Recording not found for workspace' }, 404);
  }

  const row = await c.env.DB.prepare(
    'SELECT COALESCE(MAX(sequence), -1) as n FROM recording_transcript_segments WHERE recording_id = ?1'
  )
    .bind(recordingId)
    .first<{ n: number }>();
  const nextSeq = (row?.n ?? -1) + 1;
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);

  await c.env.DB.prepare(
    `INSERT INTO recording_transcript_segments
      (id, recording_id, sequence, start_ms, end_ms, text, speaker_label, stt_model, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pipe', ?8)`
  )
    .bind(id, recordingId, nextSeq, startMs, endMs, text, speakerLabel ?? null, now)
    .run();

  return c.json({ id, sequence: nextSeq, text, startMs, endMs });
});

/** Transcript correction: update text and re-queue embedding (delete+rechunk happens in jobs). */
segments.patch(
  '/workspaces/:ws/meetings/:m/segments/:segmentId',
  requireInternal,
  async (c) => {
    const workspaceId = c.req.param('ws');
    const meetingId = c.req.param('m');
    const segmentId = c.req.param('segmentId');
    const body = await readJson(c);
  if (!body.ok) {
    return c.json({ error: 'Invalid JSON' }, 400);
  }
  const raw: unknown = body.value;
    const parsed = patchBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400);
    }
    const m = await c.env.DB.prepare(
      'SELECT id FROM meetings WHERE id = ?1 AND workspace_id = ?2'
    )
      .bind(meetingId, workspaceId)
      .first<{ id: string }>();
    if (!m) {
      return c.json({ error: 'Meeting not found for workspace' }, 404);
    }
    const row = await c.env.DB.prepare(
      'SELECT id, start_ms, end_ms, meeting_id FROM transcript_segments WHERE id = ?1 AND meeting_id = ?2'
    )
      .bind(segmentId, meetingId)
      .first<{ id: string; start_ms: number; end_ms: number; meeting_id: string }>();
    if (!row) {
      return c.json({ error: 'Segment not found' }, 404);
    }
    const now = Math.floor(Date.now() / 1000);
    await c.env.DB.prepare('UPDATE transcript_segments SET text = ?1, created_at = ?2 WHERE id = ?3')
      .bind(parsed.data.text, now, segmentId)
      .run();
    const evRaw = {
      type: 'embedding.queued' as const,
      workspaceId,
      meetingId,
      segmentId: row.id,
      segmentText: parsed.data.text,
      startMs: row.start_ms,
      endMs: row.end_ms,
      idempotencyKey: `reembed-${row.id}-${now}`,
      occurredAt: new Date().toISOString(),
    };
    const evp = embedEventSchema.safeParse(evRaw);
    if (!evp.success) {
      return c.json({ error: evp.error.flatten() }, 500);
    }
    const enq = await lpushDomainEvent(c.env, evp.data);
    return c.json({
      id: row.id,
      text: parsed.data.text,
      startMs: row.start_ms,
      endMs: row.end_ms,
      embedQueue: enq.configured ? { ok: enq.ok, error: enq.error } : { configured: false },
    });
  }
);

export { segments as segmentsRoutes };
