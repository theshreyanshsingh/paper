import type { AgentWirePayload } from '@paper/shared';

export async function fetchStreamEventsSince(
  db: D1Database,
  threadId: string,
  afterSeq: number,
  limit: number = 20_000
): Promise<Array<{ seq: number; payload: AgentWirePayload; created_at: number }>> {
  const rows = await db
    .prepare(
      `SELECT seq, payload_json, created_at FROM agent_stream_events
       WHERE thread_id = ?1 AND seq > ?2
       ORDER BY seq ASC LIMIT ?3`
    )
    .bind(threadId, afterSeq, limit)
    .all<{ seq: number; payload_json: string; created_at: number }>();
  const out: Array<{ seq: number; payload: AgentWirePayload; created_at: number }> = [];
  for (const r of rows.results ?? []) {
    let payload: AgentWirePayload;
    try {
      payload = JSON.parse(r.payload_json) as AgentWirePayload;
    } catch {
      continue;
    }
    out.push({ seq: r.seq, payload, created_at: r.created_at });
  }
  return out;
}
