import type { MiddlewareHandler } from 'hono';
import type { PaperBindings } from '../types';

const enc = new TextEncoder();

/** Constant-time comparison (no early exit on the first differing byte). */
function secretsEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.byteLength !== y.byteLength) return false;
  const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
  if (typeof subtle.timingSafeEqual === 'function') return subtle.timingSafeEqual(x, y);
  let diff = 0;
  for (let i = 0; i < x.byteLength; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

/** `X-Paper-Internal: <PAPER_INTERNAL_SECRET>` — jobs / queue workers only. */
export const requireInternal: MiddlewareHandler<{ Bindings: PaperBindings }> = async (c, next) => {
  const want = c.env.PAPER_INTERNAL_SECRET;
  if (!want) {
    return c.json({ error: 'PAPER_INTERNAL_SECRET is not configured on the Worker' }, 503);
  }
  const got = c.req.header('X-Paper-Internal') ?? c.req.header('x-paper-internal') ?? '';
  if (!secretsEqual(got, want)) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  await next();
};
