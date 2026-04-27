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
  const q = new URLSearchParams({ 'list-type': '2', prefix: p, 'max-keys': '1000' });
  const url = `${r2S3Base(c.accountId)}/${encodeURIComponent(c.bucket)}?${q.toString()}`;
  const res = await c.client.fetch(url, { method: 'GET' });
  if (!res.ok) {
    return { error: `R2 list failed ${res.status}: ${(await res.text()).slice(0, 200)}` };
  }
  const xml = await res.text();
  const keys: string[] = [];
  for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) {
    if (m[1]) keys.push(m[1]);
  }
  keys.sort();
  return keys;
}

export async function getObjectBytes(key: string): Promise<Buffer | { error: string }> {
  const c = buildAwsClientFromEnv();
  if ('error' in c) return c;
  const path = encodeKeyForUrl(key);
  const url = `${r2S3Base(c.accountId)}/${encodeURIComponent(c.bucket)}/${path}`;
  const res = await c.client.fetch(url, { method: 'GET' });
  if (!res.ok) {
    return { error: `R2 get ${key} ${res.status}: ${(await res.text()).slice(0, 200)}` };
  }
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}
