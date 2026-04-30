import { z } from 'zod';
import type { WorkerTool } from './types';
import {
  fetchRecordingTranscriptForAgent,
  listWorkspaceRecordingsOnUtcDay,
} from '../recording-queries';

const listSchema = {
  type: 'object',
  properties: {
    date: {
      type: 'string',
      description:
        'Calendar date in UTC as YYYY-MM-DD. Lists meetings (captures) the user can access in this workspace, newest first.',
    },
  },
  required: ['date'],
  additionalProperties: false,
} as const;

const transcriptSchema = {
  type: 'object',
  properties: {
    date: {
      type: 'string',
      description: 'Same UTC calendar day (YYYY-MM-DD) used with paper_list_recordings_for_date.',
    },
    recordingIndex: {
      type: 'integer',
      description:
        '1-based row number from the latest paper_list_recordings_for_date result for this date (top row is 1).',
      minimum: 1,
      maximum: 50,
    },
  },
  required: ['date', 'recordingIndex'],
  additionalProperties: false,
} as const;

const transcriptInputSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  recordingIndex: z.coerce.number().int().min(1).max(50),
});

export function buildRecordingTools(): WorkerTool[] {
  const listTool: WorkerTool = {
    name: 'paper_list_recordings_for_date',
    description:
      'List Paper captures (meetings) on a UTC calendar day the user can access. Rows numbered 1…N chain to paper_get_recording_transcript. Prefer answers from already-loaded attached meeting blocks in the thread before using this.',
    parametersJsonSchema: listSchema as unknown as Record<string, unknown>,
    isConcurrencySafe: true,
    inputSchema: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
    async execute(c, input: Record<string, unknown>) {
      const rows = await listWorkspaceRecordingsOnUtcDay(
        c.db,
        c.workspaceId,
        c.d1UserId,
        typeof input.date === 'string' ? input.date : ''
      );
      if (rows.length === 0) {
        return 'No meetings found for that UTC date (or none you can access). Try another day or confirm processing finished.';
      }
      const date = typeof input.date === 'string' ? input.date : '';
      const lines = rows.map((r, i) => {
        const ts = r.startedAt ?? r.createdAt;
        const iso = new Date(ts * 1000).toISOString();
        const title = (r.title ?? '').trim() || '(untitled)';
        return `${i + 1}. ${title} — ${r.status} — ${iso}`;
      });
      return `Meetings on ${date} (${rows.length}, newest first):\n${lines.join(
        '\n'
      )}\n\nTo read transcript, call paper_get_recording_transcript with date "${date}" and recordingIndex 1–${rows.length} (matching the row above).`;
    },
  };

  const transcriptTool: WorkerTool = {
    name: 'paper_get_recording_transcript',
    description:
      'Fetch merged STT transcript (and stored summary segment if present) for a capture selected by UTC date + 1-based index from paper_list_recordings_for_date. Use only after listing or when the thread does not already contain that meeting’s transcript.',
    parametersJsonSchema: transcriptSchema as unknown as Record<string, unknown>,
    isConcurrencySafe: true,
    inputSchema: transcriptInputSchema,
    async execute(c, input: Record<string, unknown>) {
      const parsed = transcriptInputSchema.safeParse(input);
      if (!parsed.success) {
        return '<tool_use_error>Invalid date or recordingIndex.</tool_use_error>';
      }
      const { date, recordingIndex } = parsed.data;
      const rows = await listWorkspaceRecordingsOnUtcDay(
        c.db,
        c.workspaceId,
        c.d1UserId,
        date
      );
      const r = rows[recordingIndex - 1];
      if (!r) {
        return '<tool_use_error>No meeting at that row for this date—run paper_list_recordings_for_date again.</tool_use_error>';
      }
      const res = await fetchRecordingTranscriptForAgent(c.db, c.workspaceId, c.d1UserId, r.id);
      if (!res.ok) {
        return `<tool_use_error>${res.error === 'forbidden' ? 'Access denied.' : 'Meeting not found.'}</tool_use_error>`;
      }
      return res.text;
    },
  };

  return [listTool, transcriptTool];
}
