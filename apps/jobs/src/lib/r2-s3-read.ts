import { AwsClient } from 'aws4fetch';

function r2S3Base(accountId: string): string {
  return `https://${accountId.trim()}.r2.cloudflarestorage.com`;
}

function buildAwsClientFromEnv():
  | { client: AwsClient; accountId: string; bucket: string }
  | { error: string } {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = (process.env.R2_BUCKET ?? 'paper').trim();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    return {
      error:
        'Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET in .env (same values as the Worker) so jobs can read recorded objects for STT.',
    };
  }
  return {
    client: new AwsClient({
      accessKeyId,
      secretAccessKey,
      service: 's3',
      region: 'auto',
    }),
    accountId,
    bucket,
  };
}

function encodeKeyForUrl(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}

/** List object keys with prefix, sorted (part-00000.webm, …). */
export async function listObjectKeysForPrefix(prefix: string): Promise<string[] | { error: string }> {
  const c = buildAwsClientFromEnv();
  if ('error' in c) return c;
  const p = prefix.replace(/\/?$/, '/');
  const keys: string[] = [];
  let token: string | undefined;
  for (let page = 0; page < 50; page++) {
    const q = new URLSearchParams({ 'list-type': '2', prefix: p, 'max-keys': '1000' });
    if (token) q.set('continuation-token', token);
    const url = `${r2S3Base(c.accountId)}/${encodeURIComponent(c.bucket)}?${q.toString()}`;
    const res = await c.client.fetch(url, { method: 'GET', signal: AbortSignal.timeout(30_000) }).catch((e: unknown) => e as Error);
    if (res instanceof Error) {
      return { error: `R2 list failed: ${res.message}` };
    }
    if (!res.ok) {
      return { error: `R2 list failed ${res.status}: ${(await res.text()).slice(0, 200)}` };
    }
    const xml = await res.text();
    for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) {
      if (m[1]) keys.push(decodeXmlEntities(m[1]));
    }
    const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
    const next = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1];
    if (!truncated || !next) break;
    token = decodeXmlEntities(next);
  }
  keys.sort();
  return keys;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export async function getObjectBytes(key: string): Promise<Buffer | { error: string; status?: number }> {
  const c = buildAwsClientFromEnv();
  if ('error' in c) return c;
  const path = encodeKeyForUrl(key);
  const url = `${r2S3Base(c.accountId)}/${encodeURIComponent(c.bucket)}/${path}`;
  let lastErr = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await c.client.fetch(url, { method: 'GET', signal: AbortSignal.timeout(60_000) });
      if (res.ok) {
        return Buffer.from(await res.arrayBuffer());
      }
      lastErr = `R2 get ${key} ${res.status}: ${(await res.text()).slice(0, 200)}`;
      if (res.status < 500 && res.status !== 429) {
        return { error: lastErr, status: res.status };
      }
    } catch (e) {
      lastErr = `R2 get ${key}: ${e instanceof Error ? e.message : String(e)}`;
    }
    await new Promise((r) => setTimeout(r, 500 * attempt));
  }
  return { error: lastErr };
}
