import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { createMigratedD1 } from '../test-support/miniflare-d1';
import { internalRoutes } from './internal';
import { recordingsRoutes } from './recordings';
import { isBillingRequired, shouldApplySubscriptionSync } from '../lib/workspace-billing';
import type { PaperBindings } from '../types';

/**
 * Paper Cloud billing against a real D1 with all migrations. `ws_a` has owner `u_owner`, admin
 * `u_admin` and member `u_member`; `u_out` belongs to no workspace here.
 */
const SECRET = 'test-internal-secret';
const EXT_SECRET = 'test-extension-jwt-secret';
const T0 = 1_765_000_000;

let db: D1Database;
let dispose: () => Promise<void>;
let baseEnv: PaperBindings;

beforeAll(async () => {
  ({ db, dispose } = await createMigratedD1());
  baseEnv = {
    DB: db,
    // Only checked for presence by `recordings/start` (nothing is written to R2 there).
    AUDIO_BUCKET: {} as R2Bucket,
    PAPER_INTERNAL_SECRET: SECRET,
    PAPER_EXTENSION_JWT_SECRET: EXT_SECRET,
    PAPER_APP_URL: 'https://paper.example',
  };
}, 60_000);

afterAll(async () => {
  await dispose?.();
});

async function run(sql: string, ...binds: unknown[]): Promise<void> {
  await db
    .prepare(sql)
    .bind(...binds)
    .run();
}

beforeEach(async () => {
  for (const t of [
    'workspace_ai_keys',
    'workspace_billing',
    'knowledge_documents',
    'recording_participant_invites',
    'recordings',
    'web_user_map',
    'workspace_members',
    'workspaces',
    'organizations',
    'users',
  ]) {
    await run(`DELETE FROM ${t}`);
  }
  for (const id of ['u_owner', 'u_admin', 'u_member', 'u_out']) {
    await run(
      `INSERT INTO users (id, email, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)`,
      id,
      `${id}@example.com`,
      T0
    );
    await run(
      `INSERT INTO web_user_map (web_user_id, d1_user_id, created_at) VALUES (?1, ?2, ?3)`,
      `web_${id}`,
      id,
      T0
    );
  }
  for (const ws of ['ws_a', 'ws_b']) {
    await run(
      `INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?1, ?1, ?1, ?2, ?2)`,
      `org_${ws}`,
      T0
    );
    await run(
      `INSERT INTO workspaces (id, organization_id, name, slug, created_at, updated_at) VALUES (?1, ?2, ?1, ?1, ?3, ?3)`,
      ws,
      `org_${ws}`,
      T0
    );
  }
  for (const [user, role] of [
    ['u_owner', 'owner'],
    ['u_admin', 'admin'],
    ['u_member', 'member'],
  ]) {
    await run(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?1, 'ws_a', ?2, ?3, ?4)`,
      `ws_a:${user}`,
      user,
      role,
      T0
    );
  }
});

function call(path: string, body: unknown, env: PaperBindings = baseEnv): Promise<Response> {
  return Promise.resolve(
    internalRoutes.request(
      path,
      {
        method: 'POST',
        headers: { 'X-Paper-Internal': SECRET, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      env
    )
  );
}

function syncBody(over: Record<string, unknown> = {}) {
  return {
    workspaceId: 'ws_a',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: 'sub_1',
    status: 'active',
    interval: 'month',
    currentPeriodEnd: T0 + 30 * 86400,
    cancelAtPeriodEnd: false,
    syncedAtMs: T0 * 1000,
    ...over,
  };
}

async function storedBilling() {
  return db
    .prepare(
      'SELECT stripe_customer_id, stripe_subscription_id, status, interval, cancel_at_period_end FROM workspace_billing WHERE workspace_id = ?1'
    )
    .bind('ws_a')
    .first();
}

describe('POST /billing/get', () => {
  it('shows any member the workspace billing state and their role', async () => {
    const res = await call('/billing/get', { webUserId: 'web_u_member', workspaceId: 'ws_a' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      workspaceId: 'ws_a',
      workspaceName: 'ws_a',
      viewerRole: 'member',
      billingRequired: false,
      billing: null,
    });
    expect(
      (await call('/billing/get', { webUserId: 'web_u_out', workspaceId: 'ws_a' })).status
    ).toBe(403);
  });

  it('is owner-only when asked for checkout or the portal', async () => {
    for (const user of ['web_u_admin', 'web_u_member']) {
      const res = await call('/billing/get', {
        webUserId: user,
        workspaceId: 'ws_a',
        requireOwner: true,
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'Only the workspace owner can manage billing' });
    }
    const owner = await call('/billing/get', {
      webUserId: 'web_u_owner',
      workspaceId: 'ws_a',
      requireOwner: true,
    });
    expect(owner.status).toBe(200);
    expect(((await owner.json()) as { viewerRole: string }).viewerRole).toBe('owner');
  });
});

describe('POST /billing/set-customer (owner only)', () => {
  it('refuses admins and members, and writes nothing', async () => {
    for (const user of ['web_u_admin', 'web_u_member', 'web_u_out']) {
      const res = await call('/billing/set-customer', {
        webUserId: user,
        workspaceId: 'ws_a',
        stripeCustomerId: 'cus_x',
      });
      expect(res.status).toBe(403);
    }
    expect(await storedBilling()).toBeNull();
  });

  it('stores the first customer and keeps it when a racing checkout created another', async () => {
    const first = await call('/billing/set-customer', {
      webUserId: 'web_u_owner',
      workspaceId: 'ws_a',
      stripeCustomerId: 'cus_1',
    });
    expect(await first.json()).toEqual({ stripeCustomerId: 'cus_1' });
    const second = await call('/billing/set-customer', {
      webUserId: 'web_u_owner',
      workspaceId: 'ws_a',
      stripeCustomerId: 'cus_2',
    });
    expect(await second.json()).toEqual({ stripeCustomerId: 'cus_1' });
    const lookup = await call('/billing/lookup-customer', { stripeCustomerId: 'cus_1' });
    expect(await lookup.json()).toEqual({ workspaceId: 'ws_a' });
    const unknown = await call('/billing/lookup-customer', { stripeCustomerId: 'cus_2' });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ code: 'workspace_not_found' });
  });
});

describe('POST /billing/sync', () => {
  it('stores the subscription and is idempotent', async () => {
    for (let i = 0; i < 2; i++) {
      const res = await call('/billing/sync', syncBody());
      expect(await res.json()).toEqual({ ok: true, applied: true });
    }
    const get = await call('/billing/get', { webUserId: 'web_u_owner', workspaceId: 'ws_a' });
    expect(((await get.json()) as { billing: unknown }).billing).toEqual({
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      status: 'active',
      interval: 'month',
      currentPeriodEnd: T0 + 30 * 86400,
      cancelAtPeriodEnd: false,
      updatedAt: expect.any(Number),
    });
  });

  it('ignores a stale fetch of the same subscription (out-of-order delivery)', async () => {
    await call('/billing/sync', syncBody({ status: 'canceled', syncedAtMs: T0 * 1000 + 5_000 }));
    const stale = await call(
      '/billing/sync',
      syncBody({ status: 'active', syncedAtMs: T0 * 1000 })
    );
    expect(await stale.json()).toEqual({ ok: true, applied: false });
    expect(await storedBilling()).toMatchObject({ status: 'canceled' });
  });

  it('never lets an ended subscription replace a paying one, but a new paying one replaces an ended one', async () => {
    await call('/billing/sync', syncBody({ stripeSubscriptionId: 'sub_old', status: 'canceled' }));
    await call(
      '/billing/sync',
      syncBody({ stripeSubscriptionId: 'sub_new', status: 'active', interval: 'year' })
    );
    expect(await storedBilling()).toMatchObject({
      stripe_subscription_id: 'sub_new',
      status: 'active',
      interval: 'year',
    });
    // A late `customer.subscription.deleted` for the old one arrives afterwards.
    const late = await call(
      '/billing/sync',
      syncBody({
        stripeSubscriptionId: 'sub_old',
        status: 'canceled',
        syncedAtMs: T0 * 1000 + 60_000,
      })
    );
    expect(await late.json()).toEqual({ ok: true, applied: false });
    expect(await storedBilling()).toMatchObject({
      stripe_subscription_id: 'sub_new',
      status: 'active',
    });
  });

  it('keeps the customer stored at checkout and rejects unknown workspaces', async () => {
    await call('/billing/set-customer', {
      webUserId: 'web_u_owner',
      workspaceId: 'ws_a',
      stripeCustomerId: 'cus_1',
    });
    await call('/billing/sync', syncBody({ stripeCustomerId: null, cancelAtPeriodEnd: true }));
    expect(await storedBilling()).toMatchObject({
      stripe_customer_id: 'cus_1',
      cancel_at_period_end: 1,
    });
    const missing = await call('/billing/sync', syncBody({ workspaceId: 'ws_missing' }));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: 'workspace_not_found' });
    expect((await call('/billing/sync', syncBody({ interval: 'week' }))).status).toBe(400);
  });

  it('marks only a missing workspace as workspace_not_found, not a missing route', async () => {
    // What a Worker without these routes (e.g. rolled back) answers: 404 without the code, which
    // the web app must treat as a failure so the Stripe webhook is retried.
    const res = await call('/billing/no-such-route', syncBody());
    expect(res.status).toBe(404);
    const body: unknown = await res.json().catch(() => null);
    expect((body as { code?: unknown } | null)?.code).toBeUndefined();
  });
});

describe('shouldApplySubscriptionSync', () => {
  const incoming = (subscriptionId: string, status: string, syncedAtMs = 10) => ({
    subscriptionId,
    status,
    syncedAtMs,
  });
  const stored = (
    subscriptionId: string | null,
    status: string | null,
    syncedAtMs: number | null = 10
  ) => ({
    subscriptionId,
    status,
    syncedAtMs,
  });

  it('applies the first subscription, and later fetches of the same one', () => {
    expect(shouldApplySubscriptionSync(null, incoming('sub_1', 'incomplete'))).toBe(true);
    expect(
      shouldApplySubscriptionSync(stored(null, null, null), incoming('sub_1', 'incomplete'))
    ).toBe(true);
    expect(
      shouldApplySubscriptionSync(stored('sub_1', 'active', 10), incoming('sub_1', 'past_due', 10))
    ).toBe(true);
    expect(
      shouldApplySubscriptionSync(stored('sub_1', 'active', 10), incoming('sub_1', 'past_due', 9))
    ).toBe(false);
  });

  it('prefers a paying subscription over a different one that is not', () => {
    expect(
      shouldApplySubscriptionSync(stored('sub_1', 'active'), incoming('sub_2', 'incomplete'))
    ).toBe(false);
    expect(
      shouldApplySubscriptionSync(stored('sub_1', 'trialing'), incoming('sub_2', 'canceled'))
    ).toBe(false);
    expect(
      shouldApplySubscriptionSync(stored('sub_1', 'canceled'), incoming('sub_2', 'active'))
    ).toBe(true);
    expect(
      shouldApplySubscriptionSync(stored('sub_1', 'past_due'), incoming('sub_2', 'canceled'))
    ).toBe(false);
    expect(
      shouldApplySubscriptionSync(
        stored('sub_1', 'incomplete_expired'),
        incoming('sub_2', 'incomplete')
      )
    ).toBe(true);
  });
});

describe('enforcement (PAPER_BILLING_REQUIRED)', () => {
  async function extToken(userId: string, workspaceId: string): Promise<string> {
    return new SignJWT({
      wuid: `web_${userId}`,
      email: `${userId}@example.com`,
      wid: workspaceId,
      typ: 'paper_ext_v1',
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(EXT_SECRET));
  }

  async function startRecording(env: PaperBindings): Promise<Response> {
    return recordingsRoutes.request(
      '/workspaces/ws_a/recordings/start',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await extToken('u_member', 'ws_a')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ captureMode: 'audio' }),
      },
      env
    );
  }

  async function recordingCount(): Promise<number> {
    const row = await db
      .prepare(`SELECT COUNT(*) AS n FROM recordings WHERE workspace_id = 'ws_a'`)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  it('is off unless the flag is exactly true or 1', () => {
    expect(isBillingRequired({})).toBe(false);
    expect(isBillingRequired({ PAPER_BILLING_REQUIRED: '' })).toBe(false);
    expect(isBillingRequired({ PAPER_BILLING_REQUIRED: 'false' })).toBe(false);
    expect(isBillingRequired({ PAPER_BILLING_REQUIRED: 'yes' })).toBe(false);
    expect(isBillingRequired({ PAPER_BILLING_REQUIRED: 'true' })).toBe(true);
    expect(isBillingRequired({ PAPER_BILLING_REQUIRED: ' TRUE ' })).toBe(true);
    expect(isBillingRequired({ PAPER_BILLING_REQUIRED: '1' })).toBe(true);
  });

  it('by default lets an unpaid workspace start recordings, even with Stripe keys deployed', async () => {
    const stripeKeysButNoFlag = { ...baseEnv, STRIPE_SECRET_KEY: 'sk_test_x' } as PaperBindings;
    for (const env of [baseEnv, stripeKeysButNoFlag]) {
      const res = await startRecording(env);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ recordingId: expect.any(String) });
    }
    expect(await recordingCount()).toBe(2);
  });

  it('when on, blocks new recordings and uploads without an active or trialing subscription, with a billing link', async () => {
    const env = { ...baseEnv, PAPER_BILLING_REQUIRED: 'true' };
    const blocked = await startRecording(env);
    expect(blocked.status).toBe(402);
    const body = (await blocked.json()) as { error: string; code: string; billingUrl: string };
    expect(body.code).toBe('billing_required');
    expect(body.billingUrl).toBe('https://paper.example/w/ws_a/settings?section=billing');
    expect(body.error).toContain('new recordings are paused');
    expect(body.error).toContain(body.billingUrl);
    expect(await recordingCount()).toBe(0);

    const upload = await call(
      '/workspace/knowledge-upload',
      {
        webUserId: 'web_u_member',
        workspaceId: 'ws_a',
        filename: 'a.txt',
        contentType: 'text/plain',
        dataBase64: 'aGk=',
      },
      env
    );
    expect(upload.status).toBe(402);

    // Reading stays allowed.
    expect(
      (
        await call(
          '/workspace/knowledge-list',
          { webUserId: 'web_u_member', workspaceId: 'ws_a' },
          env
        )
      ).status
    ).toBe(200);
    const get = await call('/billing/get', { webUserId: 'web_u_member', workspaceId: 'ws_a' }, env);
    expect(((await get.json()) as { billingRequired: boolean }).billingRequired).toBe(true);
  });

  /** A key row is enough for the up-front check (it never decrypts the key). */
  async function addWorkspaceKey(): Promise<void> {
    await run(
      `INSERT INTO workspace_ai_keys (workspace_id, key_ciphertext, key_last4, created_at, updated_at)
       VALUES ('ws_a', 'v1.aaaa.bbbb', 'abcd', 0, 0)`
    );
  }

  it('when on, lets active and trialing workspaces record, and blocks past_due', async () => {
    const env = { ...baseEnv, PAPER_BILLING_REQUIRED: 'true' };
    await addWorkspaceKey();
    for (const [status, expected] of [
      ['active', 200],
      ['trialing', 200],
      ['past_due', 402],
      ['canceled', 402],
    ] as const) {
      await run('DELETE FROM workspace_billing');
      await call('/billing/sync', syncBody({ status }));
      expect((await startRecording(env)).status).toBe(expected);
    }
  });

  it('when on, a paid workspace without its own OpenRouter key cannot record or upload, with a link to AI settings', async () => {
    const env = { ...baseEnv, PAPER_BILLING_REQUIRED: 'true' };
    await call('/billing/sync', syncBody({ status: 'active' }));

    const blocked = await startRecording(env);
    expect(blocked.status).toBe(409);
    const body = (await blocked.json()) as { error: string; code: string; settingsUrl: string };
    expect(body.code).toBe('openrouter_key_required');
    expect(body.settingsUrl).toBe('https://paper.example/w/ws_a/settings?section=ai');
    expect(body.error).toContain(body.settingsUrl);
    expect(await recordingCount()).toBe(0);

    const upload = await call(
      '/workspace/knowledge-upload',
      { webUserId: 'web_u_member', workspaceId: 'ws_a', filename: 'a.txt', contentType: 'text/plain', dataBase64: 'aGk=' },
      env
    );
    expect(upload.status).toBe(409);
    expect(((await upload.json()) as { code: string }).code).toBe('openrouter_key_required');

    await addWorkspaceKey();
    expect((await startRecording(env)).status).toBe(200);
  });

  it('when off, a workspace without its own key still records (self-hosted keeps the platform key)', async () => {
    expect((await startRecording(baseEnv)).status).toBe(200);
  });
});
