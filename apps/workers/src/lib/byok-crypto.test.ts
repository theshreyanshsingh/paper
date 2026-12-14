import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, importByokEncryptionKey } from './byok-crypto';

/** Base64 of 32 random bytes, like `openssl rand -base64 32`. */
function randomSecret(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
}

const PLAIN = 'sk-or-v1-fake-key-for-the-encryption-round-trip-test';

describe('BYOK encryption (AES-GCM)', () => {
  it('round-trips a key and never stores the plaintext', async () => {
    const key = (await importByokEncryptionKey(randomSecret()))!;
    const envelope = await encryptSecret(key, PLAIN, 'ws_1');
    expect(envelope).toMatch(/^v1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/);
    expect(envelope).not.toContain(PLAIN);
    expect(envelope).not.toContain(PLAIN.slice(-16));
    expect(await decryptSecret(key, envelope, 'ws_1')).toBe(PLAIN);
  });

  it('uses a fresh IV each time', async () => {
    const key = (await importByokEncryptionKey(randomSecret()))!;
    const a = await encryptSecret(key, PLAIN, 'ws_1');
    const b = await encryptSecret(key, PLAIN, 'ws_1');
    expect(a).not.toBe(b);
    expect(a.split('.')[1]).not.toBe(b.split('.')[1]);
  });

  it('refuses a ciphertext moved to another workspace (additional data)', async () => {
    const key = (await importByokEncryptionKey(randomSecret()))!;
    const envelope = await encryptSecret(key, PLAIN, 'ws_1');
    await expect(decryptSecret(key, envelope, 'ws_2')).rejects.toBeDefined();
  });

  it('refuses a different encryption key and a tampered ciphertext', async () => {
    const key = (await importByokEncryptionKey(randomSecret()))!;
    const other = (await importByokEncryptionKey(randomSecret()))!;
    const envelope = await encryptSecret(key, PLAIN, 'ws_1');
    await expect(decryptSecret(other, envelope, 'ws_1')).rejects.toBeDefined();

    const [v, iv, ct] = envelope.split('.');
    const bytes = Uint8Array.from(atob(ct!), (ch) => ch.charCodeAt(0));
    bytes[0] = bytes[0]! ^ 0xff;
    const tampered = `${v}.${iv}.${btoa(String.fromCharCode(...bytes))}`;
    await expect(decryptSecret(key, tampered, 'ws_1')).rejects.toBeDefined();
    await expect(decryptSecret(key, 'v2.x.y', 'ws_1')).rejects.toThrow(/Unsupported/);
  });

  it('reports the feature unavailable without a valid 32-byte base64 secret', async () => {
    expect(await importByokEncryptionKey(undefined)).toBeNull();
    expect(await importByokEncryptionKey('   ')).toBeNull();
    expect(await importByokEncryptionKey(btoa('too short'))).toBeNull();
    expect(await importByokEncryptionKey('not base64 at all!!')).toBeNull();
    expect(await importByokEncryptionKey(randomSecret())).not.toBeNull();
  });
});
