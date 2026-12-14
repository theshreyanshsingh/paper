import pg from 'pg';

const { Client } = pg;

export type EmbedRow = {
  workspaceId: string;
  meetingId: string;
  segmentId: string;
  chunkIndex: number;
  content: string;
  startMs: number;
  endMs: number;
  embedding: number[];
};

function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`;
}

export async function insertEmbeddingChunk(input: {
  databaseUrl: string;
  row: EmbedRow;
}): Promise<void> {
  if (input.row.embedding.length !== 1536) {
    throw new Error(`embed: expected 1536 dims, got ${input.row.embedding.length}`);
  }
  const c = new Client({ connectionString: input.databaseUrl });
  await c.connect();
  try {
    const v = toVectorLiteral(input.row.embedding);
    await c.query(
      `INSERT INTO embed_chunks (workspace_id, meeting_id, segment_id, chunk_index, content, start_ms, end_ms, embedding)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::vector)
       ON CONFLICT (meeting_id, segment_id, chunk_index) DO UPDATE SET
         content = EXCLUDED.content,
         embedding = EXCLUDED.embedding,
         created_at = now()`,
      [
        input.row.workspaceId,
        input.row.meetingId,
        input.row.segmentId,
        input.row.chunkIndex,
        input.row.content,
        input.row.startMs,
        input.row.endMs,
        v,
      ]
    );
  } finally {
    await c.end();
  }
}

export async function deleteEmbeddingsForSegment(input: {
  databaseUrl: string;
  meetingId: string;
  segmentId: string;
}): Promise<void> {
  const c = new Client({ connectionString: input.databaseUrl });
  await c.connect();
  try {
    await c.query(
      'DELETE FROM embed_chunks WHERE meeting_id = $1 AND segment_id = $2',
      [input.meetingId, input.segmentId]
    );
  } finally {
    await c.end();
  }
}

/** Drops every vector row of a meeting (used before a re-merge writes fresh segment ids). */
export async function deleteEmbeddingsForMeeting(input: { databaseUrl: string; meetingId: string }): Promise<number> {
  const c = new Client({ connectionString: input.databaseUrl });
  await c.connect();
  try {
    const r = await c.query('DELETE FROM embed_chunks WHERE meeting_id = $1', [input.meetingId]);
    return r.rowCount ?? 0;
  } finally {
    await c.end();
  }
}

export async function searchSimilarChunks(input: {
  databaseUrl: string;
  workspaceId: string;
  meetingId: string;
  queryEmbedding: number[];
  k: number;
}): Promise<{ content: string; segmentId: string; chunkIndex: number }[]> {
  const c = new Client({ connectionString: input.databaseUrl });
  await c.connect();
  try {
    const v = toVectorLiteral(input.queryEmbedding);
    const res = await c.query<{
      content: string;
      segment_id: string;
      chunk_index: number;
    }>(
      `SELECT content, segment_id, chunk_index
       FROM embed_chunks
       WHERE workspace_id = $1 AND meeting_id = $2
       ORDER BY embedding <=> $3::vector
       LIMIT $4`,
      [input.workspaceId, input.meetingId, v, input.k]
    );
    return res.rows.map((r) => ({
      content: r.content,
      segmentId: r.segment_id,
      chunkIndex: r.chunk_index,
    }));
  } finally {
    await c.end();
  }
}
