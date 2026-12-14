/**
 * AES-256-GCM (WebCrypto) for workspace-supplied secrets such as a customer's OpenRouter key.
 *
 * The data key comes from the Worker secret `PAPER_BYOK_ENCRYPTION_KEY` (standard base64 of exactly
 * 32 random bytes, e.g. `openssl rand -base64 32`). Without it the feature is unavailable: nothing
 * is ever stored in plaintext.
 *
 * Stored form: `v1.<base64 12-byte IV>.<base64 ciphertext+tag>`. The caller passes additional
 * authenticated data (the workspace id), so a ciphertext copied onto another workspace's row fails
 * to decrypt instead of quietly billing the wrong customer.
 */

const ENVELOPE_VERSION = 'v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;

const enc = new TextEncoder();
const dec = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const normalized = b64.trim().replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Imported key per secret value (the secret is constant for an isolate's lifetime). */
let cached: { raw: string; key: CryptoKey } | null = null;

/**
 * The AES-GCM key from `PAPER_BYOK_ENCRYPTION_KEY`, or `null` when it is unset or not a base64
 * 32-byte value (the feature then reports itself unavailable).
 */
export async function importByokEncryptionKey(raw: string | undefined): Promise<CryptoKey | null> {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (cached?.raw === trimmed) return cached.key;
  const bytes = base64ToBytes(trimmed);
  if (!bytes || bytes.byteLength !== KEY_BYTES) {
    console.error('[byok] PAPER_BYOK_ENCRYPTION_KEY must be base64 of exactly 32 bytes; BYOK is disabled');
    return null;
  }
  const key = await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  cached = { raw: trimmed, key };
  return key;
}

export async function encryptSecret(key: CryptoKey, plaintext: string, aad: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(aad) },
    key,
    enc.encode(plaintext)
  );
  return `${ENVELOPE_VERSION}.${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(ct))}`;
}

/** Throws on a malformed envelope, a different key, or a different `aad`. */
export async function decryptSecret(key: CryptoKey, envelope: string, aad: string): Promise<string> {
  const [version, ivB64, ctB64, ...rest] = envelope.split('.');
  if (version !== ENVELOPE_VERSION || !ivB64 || !ctB64 || rest.length > 0) {
    throw new Error('Unsupported encrypted secret format');
  }
  const iv = base64ToBytes(ivB64);
  const ct = base64ToBytes(ctB64);
  if (!iv || iv.byteLength !== IV_BYTES || !ct) {
    throw new Error('Malformed encrypted secret');
  }
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, ct);
  return dec.decode(pt);
}
