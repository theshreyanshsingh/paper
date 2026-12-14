type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_SENDS = 5;
const PRUNE_AT = 10_000;

export function allowOtpSend(
  key: string,
  maxSends: number = MAX_SENDS,
): { ok: true } | { ok: false; retryAfterMs: number } {
  const now = Date.now();
  if (buckets.size > PRUNE_AT) {
    for (const [k, v] of buckets) {
      if (now >= v.resetAt) buckets.delete(k);
    }
  }
  let b = buckets.get(key);
  if (!b || now >= b.resetAt) {
    b = { count: 0, resetAt: now + WINDOW_MS };
    buckets.set(key, b);
  }
  if (b.count >= maxSends) {
    return { ok: false, retryAfterMs: Math.max(0, b.resetAt - now) };
  }
  b.count += 1;
  return { ok: true };
}

/**
 * Client IP for rate limiting. Proxy-set headers win over the left-most `X-Forwarded-For`
 * entry, which the client can spoof (the per-email limit does not depend on this).
 */
export function clientIpForRateLimit(headers: Headers): string {
  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const vercel = headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  if (vercel) return vercel;
  return headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
}
