import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataUrlToArrayBuffer, hasFontFamily } from '../src/lib/font-face';

describe('dataUrlToArrayBuffer', () => {
  test('decodes the bundled font exactly', () => {
    const bytes = readFileSync(join(import.meta.dir, '../font/SpaceGrotesk-Latin.woff2'));
    const url = `data:font/woff2;base64,${bytes.toString('base64')}`;
    const out = new Uint8Array(dataUrlToArrayBuffer(url));
    expect(out.length).toBe(bytes.length);
    expect(Buffer.from(out).equals(bytes)).toBe(true);
    // woff2 signature
    expect(String.fromCharCode(...out.slice(0, 4))).toBe('wOF2');
  });

  test('rejects non-base64 and non-data URLs', () => {
    expect(() => dataUrlToArrayBuffer('https://fonts.gstatic.com/x.woff2')).toThrow();
    expect(() => dataUrlToArrayBuffer('data:font/woff2,abc')).toThrow();
  });
});

describe('hasFontFamily', () => {
  test('matches the family by name, quoted or not, and nothing else', () => {
    expect(hasFontFamily([{ family: '"Paper Ext Space Grotesk"' }], 'Paper Ext Space Grotesk')).toBe(true);
    expect(hasFontFamily([{ family: 'Paper Ext Space Grotesk' }], 'Paper Ext Space Grotesk')).toBe(true);
    expect(hasFontFamily([{ family: 'Space Grotesk' }], 'Paper Ext Space Grotesk')).toBe(false);
    expect(hasFontFamily([], 'Paper Ext Space Grotesk')).toBe(false);
  });
});
