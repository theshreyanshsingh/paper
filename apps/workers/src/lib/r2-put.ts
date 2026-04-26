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
export type R2PutBody = ArrayBuffer | ReadableStream<Uint8Array> | string;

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
      body: data,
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
  await env.AUDIO_BUCKET.put(key, data, {
    httpMetadata: options.contentType ? { contentType: options.contentType } : undefined,
  });
}

export function hasWritableR2Storage(env: PaperBindings): boolean {
  return r2S3ApiConfigured(env) || !!env.AUDIO_BUCKET;
}
