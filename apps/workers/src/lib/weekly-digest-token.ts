/**
 * Signed one-click unsubscribe tokens for the weekly digest: base64url(HMAC-SHA256(secret,
 * purpose + userId)), keyed with the existing `PAPER_INTERNAL_SECRET`. The purpose prefix keeps these
 * tokens from being valid for anything else signed with the same secret. Tokens do not expire;
 * rotating `PAPER_INTERNAL_SECRET` invalidates links in mail already sent.
 */
const PURPOSE = 'paper:weekly-digest-unsubscribe:v1:';
const enc = new TextEncoder();

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(token: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) return null;
  const b64 = token.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (token.length % 4)) % 4);
  try {
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function signWeeklyDigestUnsubscribeToken(secret: string, userId: string): Promise<string> {
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(PURPOSE + userId));
  return toBase64Url(new Uint8Array(sig));
}

/** Constant-time check (WebCrypto `verify`). */
export async function verifyWeeklyDigestUnsubscribeToken(
  secret: string,
  userId: string,
  token: string
): Promise<boolean> {
  const sig = fromBase64Url(token);
  if (!sig || !userId) return false;
  return crypto.subtle.verify('HMAC', await hmacKey(secret), sig, enc.encode(PURPOSE + userId));
}
