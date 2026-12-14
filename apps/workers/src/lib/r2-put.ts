import { AwsClient } from 'aws4fetch';
import type { PaperBindings } from '../types';

const r2S3Endpoint = (accountId: string) => `https://${accountId.trim()}.r2.cloudflarestorage.com`;

export function r2S3ApiConfigured(env: PaperBindings): boolean {
  if (env.PAPER_R2_USE_S3_API !== 'true' && env.PAPER_R2_USE_S3_API !== '1') {
    return false;
  }
  return !!(
    env.R2_ACCESS_KEY_ID?.trim() &&
    env.R2_SECRET_ACCESS_KEY?.trim() &&
    env.R2_ACCOUNT_ID?.trim() &&
    (env.R2_BUCKET ?? 'paper').trim()
  );
}

/**
 * Puts an object into R2. When `PAPER_R2_USE_S3_API=1` and R2 API credentials are set, uses the
 * R2 S3-compatible HTTP API (real bucket) so local `wrangler dev` is not limited to the Miniflare
 * R2 sim. Otherwise uses the `AUDIO_BUCKET` binding.
 */
/** S3 API PUT must send `Content-Length`; streams are fully buffered in this path. */
export type R2PutBody = ArrayBuffer | Uint8Array | ReadableStream<Uint8Array> | string;

export async function putR2Object(
  env: PaperBindings,
  key: string,
  data: R2PutBody,
  options: { contentType?: string } = {}
): Promise<void> {
  if (r2S3ApiConfigured(env)) {
    if (!env.R2_ACCESS_KEY_ID?.trim() || !env.R2_SECRET_ACCESS_KEY?.trim()) {
      throw new Error('R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY are required for S3 API storage');
    }
    const body: ArrayBuffer | Uint8Array | string =
      data instanceof ReadableStream ? await new Response(data).arrayBuffer() : data;
    const accountId = env.R2_ACCOUNT_ID!.trim();
    const bucket = (env.R2_BUCKET ?? 'paper').trim();
    const pathKey = key
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    const url = `${r2S3Endpoint(accountId)}/${encodeURIComponent(bucket)}/${pathKey}`;
    const client = new AwsClient({
      accessKeyId: env.R2_ACCESS_KEY_ID.trim(),
      secretAccessKey: env.R2_SECRET_ACCESS_KEY.trim(),
      service: 's3',
      region: 'auto',
    });
    const headers: Record<string, string> = {};
    if (options.contentType) {
      headers['Content-Type'] = options.contentType;
    }
    const res = await client.fetch(url, {
      method: 'PUT',
      body,
      headers,
    });
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`R2 S3 API PUT ${res.status}: ${errBody || res.statusText}`);
    }
    return;
  }
  if (!env.AUDIO_BUCKET) {
    throw new Error('AUDIO_BUCKET binding is not available');
  }
  /** R2 binding rejects unknown-length streams; buffer like the S3 path (see recording-merge chained parts). */
  const bodyForPut: ArrayBuffer | Uint8Array | string =
    data instanceof ReadableStream ? await new Response(data).arrayBuffer() : data;
  await env.AUDIO_BUCKET.put(key, bodyForPut, {
    httpMetadata: options.contentType ? { contentType: options.contentType } : undefined,
  });
}

/** Stream + content-type for one object; mirrors {@link putR2Object} (S3 API vs binding). */
export type R2GetObjectResult = {
  body: ReadableStream;
  contentType: string | undefined;
};

/**
 * Reads an object from R2. When `PAPER_R2_USE_S3_API=1`, uses the same S3 endpoint as uploads so
 * local dev can play back parts stored in the real bucket (Miniflare `AUDIO_BUCKET` would be empty).
 */
export async function getR2Object(env: PaperBindings, key: string): Promise<R2GetObjectResult | null> {
  if (r2S3ApiConfigured(env)) {
    const accountId = env.R2_ACCOUNT_ID!.trim();
    const bucket = (env.R2_BUCKET ?? 'paper').trim();
    const pathKey = key
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    const url = `${r2S3Endpoint(accountId)}/${encodeURIComponent(bucket)}/${pathKey}`;
    const client = new AwsClient({
      accessKeyId: env.R2_ACCESS_KEY_ID!.trim(),
      secretAccessKey: env.R2_SECRET_ACCESS_KEY!.trim(),
      service: 's3',
      region: 'auto',
    });
    const res = await client.fetch(url, { method: 'GET' });
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`R2 S3 API GET ${res.status}: ${errBody || res.statusText}`);
    }
    if (!res.body) {
      return null;
    }
    return {
      body: res.body,
      contentType: res.headers.get('Content-Type') ?? undefined,
    };
  }
  if (!env.AUDIO_BUCKET) {
    return null;
  }
  const obj = await env.AUDIO_BUCKET.get(key);
  if (!obj?.body) {
    return null;
  }
  return {
    body: obj.body,
    contentType: obj.httpMetadata?.contentType,
  };
}

export function hasWritableR2Storage(env: PaperBindings): boolean {
  return r2S3ApiConfigured(env) || !!env.AUDIO_BUCKET;
}

/** Best-effort delete: ignores 404. */
export async function deleteR2Object(env: PaperBindings, key: string): Promise<void> {
  if (r2S3ApiConfigured(env)) {
    if (!env.R2_ACCESS_KEY_ID?.trim() || !env.R2_SECRET_ACCESS_KEY?.trim()) {
      throw new Error('R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY are required for S3 API storage');
    }
    const accountId = env.R2_ACCOUNT_ID!.trim();
    const bucket = (env.R2_BUCKET ?? 'paper').trim();
    const pathKey = key
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    const url = `${r2S3Endpoint(accountId)}/${encodeURIComponent(bucket)}/${pathKey}`;
    const client = new AwsClient({
      accessKeyId: env.R2_ACCESS_KEY_ID.trim(),
      secretAccessKey: env.R2_SECRET_ACCESS_KEY.trim(),
      service: 's3',
      region: 'auto',
    });
    const res = await client.fetch(url, { method: 'DELETE' });
    if (res.status === 404) {
      return;
    }
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`R2 S3 API DELETE ${res.status}: ${errBody || res.statusText}`);
    }
    return;
  }
  if (!env.AUDIO_BUCKET) {
    throw new Error('AUDIO_BUCKET binding is not available');
  }
  await env.AUDIO_BUCKET.delete(key);
}

/** R2 (binding and S3 API) accept at most this many keys per list page / bulk delete. */
export const R2_MAX_KEYS_PER_CALL = 1000;

function decodeXmlText(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** One page (≤1000) of objects (key + size) under `prefix`; `cursor` is set when more pages remain. */
export async function listR2Objects(
  env: PaperBindings,
  prefix: string,
  cursor?: string
): Promise<{ objects: { key: string; size: number }[]; cursor?: string }> {
  if (r2S3ApiConfigured(env)) {
    const accountId = env.R2_ACCOUNT_ID!.trim();
    const bucket = (env.R2_BUCKET ?? 'paper').trim();
    const qs = new URLSearchParams({ 'list-type': '2', prefix, 'max-keys': String(R2_MAX_KEYS_PER_CALL) });
    if (cursor) qs.set('continuation-token', cursor);
    const client = new AwsClient({
      accessKeyId: env.R2_ACCESS_KEY_ID!.trim(),
      secretAccessKey: env.R2_SECRET_ACCESS_KEY!.trim(),
      service: 's3',
      region: 'auto',
    });
    const res = await client.fetch(`${r2S3Endpoint(accountId)}/${encodeURIComponent(bucket)}?${qs.toString()}`, {
      method: 'GET',
    });
    const xml = await res.text();
    if (!res.ok) {
      throw new Error(`R2 S3 API LIST ${res.status}: ${xml || res.statusText}`);
    }
    const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map((m) => {
      const body = m[1] ?? '';
      const key = decodeXmlText(/<Key>([\s\S]*?)<\/Key>/.exec(body)?.[1] ?? '');
      const size = Number(/<Size>(\d+)<\/Size>/.exec(body)?.[1] ?? NaN);
      return { key, size };
    });
    const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
    const next = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1];
    return {
      objects: objects.filter((o) => o.key.length > 0),
      cursor: truncated && next ? decodeXmlText(next) : undefined,
    };
  }
  if (!env.AUDIO_BUCKET) {
    throw new Error('AUDIO_BUCKET binding is not available');
  }
  const page = await env.AUDIO_BUCKET.list({ prefix, cursor, limit: R2_MAX_KEYS_PER_CALL });
  return {
    objects: page.objects.map((o) => ({ key: o.key, size: o.size })),
    cursor: page.truncated ? page.cursor : undefined,
  };
}

/** One page (≤1000) of object keys under `prefix`; `cursor` is set when more pages remain. */
export async function listR2Keys(
  env: PaperBindings,
  prefix: string,
  cursor?: string
): Promise<{ keys: string[]; cursor?: string }> {
  const page = await listR2Objects(env, prefix, cursor);
  return { keys: page.objects.map((o) => o.key), cursor: page.cursor };
}

/** Deletes up to {@link R2_MAX_KEYS_PER_CALL} keys; throws on failure so callers can retry. */
export async function deleteR2Keys(env: PaperBindings, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  if (keys.length > R2_MAX_KEYS_PER_CALL) {
    throw new Error(`deleteR2Keys: at most ${R2_MAX_KEYS_PER_CALL} keys per call`);
  }
  if (r2S3ApiConfigured(env)) {
    // Local-dev path: per-key DELETE (the S3 multi-delete call needs a Content-MD5 body hash).
    for (const key of keys) {
      await deleteR2Object(env, key);
    }
    return;
  }
  if (!env.AUDIO_BUCKET) {
    throw new Error('AUDIO_BUCKET binding is not available');
  }
  await env.AUDIO_BUCKET.delete(keys);
}
