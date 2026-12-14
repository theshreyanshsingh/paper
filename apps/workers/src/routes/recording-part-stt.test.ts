import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMigratedD1 } from '../test-support/miniflare-d1';
import { internalRoutes } from './internal';
import type { PaperBindings } from '../types';

/** Jobs read part STT rows: all of them for the merge, or one (`?partIndex=`) for a part job. */
const SECRET = 'test-internal-secret';
const T0 = 1_765_000_000;

let db: D1Database;
let dispose: () => Promise<void>;
let env: PaperBindings;

beforeAll(async () => {
  ({ db, dispose } = await createMigratedD1());
  env = { DB: db, PAPER_INTERNAL_SECRET: SECRET } as unknown as PaperBindings;
  const seed = [
    `INSERT INTO users (id, email, created_at, updated_at) VALUES ('u_1', 'u1@example.com', ${T0}, ${T0})`,
    `INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('org_1', 'org_1', 'org_1', ${T0}, ${T0})`,
    `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES ('ws_1', 'org_1', 'ws_1', 'ws_1', ${T0}, ${T0})`,
    `INSERT INTO recordings (id, workspace_id, user_id, capture_mode, status, created_at, updated_at) VALUES ('rec_1', 'ws_1', 'u_1', 'audio', 'processing', ${T0}, ${T0})`,
    `INSERT INTO recording_part_stt (recording_id, part_index, text, updated_at) VALUES ('rec_1', 0, 'zero', ${T0})`,
    `INSERT INTO recording_part_stt (recording_id, part_index, text, updated_at) VALUES ('rec_1', 2, 'two', ${T0})`,
  ];
  for (const sql of seed) await db.prepare(sql).run();
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

async function get(query = ''): Promise<Response> {
  return internalRoutes.request(`/recording/rec_1/part-stt${query}`, { headers: { 'X-Paper-Internal': SECRET } }, env);
}

describe('GET /recording/:id/part-stt', () => {
  it('lists every part for the merge', async () => {
    expect(await (await get()).json()).toEqual({
      parts: [
        { partIndex: 0, text: 'zero' },
        { partIndex: 2, text: 'two' },
      ],
    });
  });

  it('returns one part, or none, with ?partIndex', async () => {
    expect(await (await get('?partIndex=2')).json()).toEqual({ parts: [{ partIndex: 2, text: 'two' }] });
    expect(await (await get('?partIndex=1')).json()).toEqual({ parts: [] });
    expect((await get('?partIndex=x')).status).toBe(400);
  });
});
