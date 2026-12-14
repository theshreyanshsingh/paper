/**
 * Space Grotesk (latin subset, variable 300–700), bundled with the extension: see
 * `font/SpaceGrotesk-Latin.woff2` and its SIL OFL license `font/OFL.txt`.
 *
 * The bytes are inlined into each bundle (`?inline` → data URL) and registered with the FontFace
 * API from an ArrayBuffer, so:
 *   - nothing is fetched: no request to Google, none the page's CSP `font-src` can block, and the
 *     font is not a web-accessible resource pages could probe for;
 *   - `@font-face` is not needed (Chrome ignores it inside a shadow root).
 *
 * The face is registered in the page's FontFaceSet (the only place shadow-DOM text can find fonts)
 * under a private family name, so it can never restyle the page's own text.
 */
import fontDataUrl from '../../font/SpaceGrotesk-Latin.woff2?inline';
import { dataUrlToArrayBuffer, hasFontFamily } from './font-face';

export const PAPER_FONT_FAMILY = 'Paper Ext Space Grotesk';

/** The bundled font as a `data:font/woff2;base64,…` URL (passed to injected functions as-is). */
export const PAPER_FONT_DATA_URL: string = fontDataUrl;

const pending = new WeakMap<Document, Promise<void>>();

/**
 * Register the bundled font in `doc` once. Never rejects: if the font cannot load, the stack in
 * `popup.css` (`--paper-font`) falls back to the system UI font and the panel still works.
 */
export function ensurePaperFont(doc: Document = document): Promise<void> {
  if (hasFontFamily(doc.fonts, PAPER_FONT_FAMILY)) {
    return Promise.resolve();
  }
  let p = pending.get(doc);
  if (!p) {
    p = (async () => {
      const face = new FontFace(PAPER_FONT_FAMILY, dataUrlToArrayBuffer(PAPER_FONT_DATA_URL), {
        style: 'normal',
        weight: '300 700',
        display: 'swap',
      });
      await face.load();
      if (!hasFontFamily(doc.fonts, PAPER_FONT_FAMILY)) {
        doc.fonts.add(face);
      }
    })().catch((error: unknown) => {
      pending.delete(doc);
      console.warn('paper: could not load the Paper font; using the system font', error);
    });
    pending.set(doc, p);
  }
  return p;
}
