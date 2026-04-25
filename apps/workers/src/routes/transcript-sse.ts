import { Hono } from 'hono';
import { transcriptSseDataSchema, type TranscriptSseData } from '@paper/shared';
import { parseTranscriptStreamCursor } from '../lib/transcript-cursor';
import { requireExtensionAuth, type ExtAuthVariables } from '../middleware/extension-auth';
import type { PaperBindings } from '../types';

const app = new Hono<{ Bindings: PaperBindings; Variables: ExtAuthVariables }>();

/** Polling + heartbeats: keeps the connection open until the client aborts (or `maxDurationMs`). */
const POLL_MS = 2_000;
const HEARTBEAT_MS = 20_000;
const DEFAULT_MAX_MS = 1000 * 60 * 30; // 30 minutes

app.get('/workspaces/:ws/meetings/:m/transcript/stream', requireExtensionAuth, async (c) => {
  if (!c.env.DB) {
    return c.json({ error: 'D1 not bound' }, 503);
  }
  const workspaceId = c.req.param('ws');
  const meetingId = c.req.param('m');
  const afterSequence = parseTranscriptStreamCursor(
    c.req.header('Last-Event-ID') ?? c.req.header('last-event-id') ?? undefined,
    c.req.query('after') ?? c.req.query('afterSequence')
  );

  const maxDurationMs = Math.min(
    Math.max(1, Number(c.req.query('maxMs')) || DEFAULT_MAX_MS),
    1000 * 60 * 120
  );

  const meeting = await c.env.DB.prepare(
    'SELECT id FROM meetings WHERE id = ?1 AND workspace_id = ?2'
  )
    .bind(meetingId, workspaceId)
    .first<{ id: string }>();
  if (!meeting) {
    return c.json({ error: 'Meeting not found' }, 404);
  }

  c.header('Content-Type', 'text/event-stream; charset=utf-8');
  c.header('Cache-Control', 'no-cache');
  c.header('Connection', 'keep-alive');
  c.header('X-Accel-Buffering', 'no');

  const db = c.env.DB;
  const enc = new TextEncoder();
  const release = { close: (): void => undefined };

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let lastSeq = afterSequence;
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          clearInterval(pollT);
          clearInterval(hbT);
          clearTimeout(maxT);
        } catch {
          /* noop */
        }
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };

      const emitRow = (r: {
        id: string;
        meeting_id: string;
        sequence: number;
        start_ms: number;
        end_ms: number;
        text: string;
      }) => {
        const payload: TranscriptSseData = {
          type: 'segment',
          meetingId: r.meeting_id,
          segmentId: r.id,
          sequence: r.sequence,
          text: r.text,
          startMs: r.start_ms,
          endMs: r.end_ms,
        };
        const parsed = transcriptSseDataSchema.parse(payload);
        if (parsed.type === 'segment') {
          const id = `s-${parsed.sequence}`;
          controller.enqueue(enc.encode(`id: ${id}\ndata: ${JSON.stringify(parsed)}\n\n`));
        }
      };

      const poll = async () => {
        if (closed) return;
        try {
          const out = await db
            .prepare(
              `SELECT id, meeting_id, sequence, start_ms, end_ms, text
               FROM transcript_segments
               WHERE meeting_id = ?1 AND sequence > ?2
               ORDER BY sequence ASC`
            )
            .bind(meetingId, lastSeq)
            .all<{
              id: string;
              meeting_id: string;
              sequence: number;
              start_ms: number;
              end_ms: number;
              text: string;
            }>();
          for (const r of out.results ?? []) {
            if (r.sequence > lastSeq) {
              lastSeq = r.sequence;
            }
            emitRow(r);
          }
        } catch {
          if (!closed) {
            close();
          }
        }
      };

      const sendHb = () => {
        if (closed) return;
        const hb: TranscriptSseData = { type: 'heartbeat', t: Date.now() };
        try {
          controller.enqueue(
            enc.encode(`data: ${JSON.stringify(transcriptSseDataSchema.parse(hb))}\n\n`)
          );
        } catch {
          close();
        }
      };

      const pollT = setInterval(() => {
        void poll();
      }, POLL_MS);
      const hbT = setInterval(sendHb, HEARTBEAT_MS);
      const maxT = setTimeout(close, maxDurationMs);

      void (async () => {
        await poll();
        sendHb();
      })();

      release.close = close;
    },
    cancel() {
      release.close();
    },
  });

  return new Response(body);
});

export { app as transcriptSseRoutes };
