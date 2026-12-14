/** Pure helpers for registering bundled fonts (no Vite asset imports, so tests can load them). */

/** Decode a base64 `data:` URL into its bytes. */
export function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
  const comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || comma < 0 || !dataUrl.slice(0, comma).endsWith(';base64')) {
    throw new Error('Expected a base64 data: URL');
  }
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * True when a face of `family` is in `fonts`. (`FontFaceSet.check()` cannot answer this: it returns
 * true for families it has never heard of, which is why the old in-page font never loaded.)
 */
export function hasFontFamily(fonts: Iterable<{ family: string }>, family: string): boolean {
  for (const face of fonts) {
    if (face.family.replace(/["']/g, '') === family) {
      return true;
    }
  }
  return false;
}
