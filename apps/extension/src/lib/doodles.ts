/**
 * Hand-drawn ink icons for the extension UI, matching the marketing site's doodles.
 *
 * The paths are static strings generated once with the seeded rough-path helpers in
 * `apps/web/components/marketing/doodles.tsx` (`DoodleIcon` names `transcript`, `mic`, `check`,
 * `saved`, `clock`, plus a few UI glyphs drawn with the same `roughLine` / `roughRoundRect` /
 * `roughEllipse` settings: `amount: 0.55, passes: 1`). Static strings keep the extension free of the
 * generator and of React. Everything strokes with `currentColor`, so the text color sets the ink.
 */

export type DoodleName =
  | 'transcript'
  | 'mic'
  | 'camera'
  | 'check'
  | 'saved'
  | 'clock'
  | 'x'
  | 'minus'
  | 'external'
  | 'alert'
  | 'grip';

type Doodle = { d: string; dots?: ReadonlyArray<readonly [number, number, number]> };

/** 48 × 48 viewBox. */
const DOODLES: Record<DoodleName, Doodle> = {
  transcript: {
    d: 'M9.9 9.9C10.1 9.5 10.3 7.6 10.9 7C11.6 6.5 10.1 6.6 14 6.4C17.9 6.2 30.6 5.7 34.4 5.8C38.2 6 36.2 6.8 36.8 7.5C37.3 8.1 37.4 4.8 37.7 9.8C37.9 14.9 38.3 32.6 38.1 37.8C37.9 43.1 37.1 40.6 36.4 41.3C35.6 42 37.3 42 33.7 42.1C30 42.1 18.1 41.8 14.4 41.5C10.6 41.3 11.9 41.1 11.2 40.5C10.4 39.9 10.3 43 10.1 38C9.8 32.9 9.4 15 9.5 10.1C9.5 5.3 10.1 9.1 10.3 8.9M16 14.9Q24 14.8 31.9 14.9M15.8 20.8Q22.9 20.7 30.1 20.9M15.9 27.2Q23.9 27 31.9 26.8M16 33.1Q20.5 32.9 25 33.1',
  },
  mic: {
    d: 'M18 12C18.3 11.3 18.8 8.9 19.9 7.9C20.9 6.9 23.8 6.3 24.4 6C25 5.7 22.9 5.8 23.5 6C24.2 6.3 27.3 6.6 28.4 7.7C29.4 8.8 29.7 10 30 12.4C30.2 14.8 30.2 19.9 29.9 22.2C29.7 24.4 29.5 24.9 28.4 25.9C27.4 26.8 24.4 27.4 23.6 27.8C22.9 28.1 24.5 28.2 23.9 27.9C23.3 27.5 20.8 26.8 19.8 25.8C18.9 24.9 18.4 24.3 18.1 22.1C17.8 19.8 17.8 14.3 17.9 12.4C18 10.5 18.5 10.9 18.7 10.6M11.8 21.5C12.1 22.9 12.6 27.6 13.6 29.5C14.6 31.4 15.8 32 17.6 33C19.4 33.9 22.1 35 24.2 35.2C26.3 35.3 28.4 34.7 30.1 33.8C31.7 32.8 33 31.4 34 29.5C34.9 27.5 35.5 23.3 35.8 22M24 35Q24.3 37.9 23.8 40.8M17 42Q24 41.7 31 41.9',
  },
  camera: {
    d: 'M4.8 17.7C5.1 17.3 5.7 15.8 6.5 15.2C7.2 14.7 5.6 14.5 9.3 14.4C12.9 14.2 24.6 14.1 28.3 14.2C31.9 14.3 30.6 14.3 31.3 14.9C32 15.5 32.4 15.1 32.4 17.8C32.5 20.4 31.7 27.9 31.5 30.6C31.3 33.4 31.8 33.6 31.3 34.3C30.7 34.9 31.9 34.5 28.3 34.5C24.6 34.6 13.1 34.8 9.3 34.7C5.6 34.6 6.8 34.6 6 33.9C5.3 33.3 5.3 33.4 5 30.8C4.7 28.2 4.2 20.6 4.3 18.2C4.4 15.9 5.2 17.1 5.4 16.8M32.1 21.2Q37.4 17.8 42.9 15M43.1 15.2Q43.4 24.5 43 33.8M43 34Q37.6 30.9 32.1 28M32 28Q31.6 24.5 32 21.1',
  },
  check: { d: 'M9.7 24.6C11.2 26.1 13.9 35.7 18.7 33.9C23.5 32.1 35.1 17.3 38.4 14' },
  saved: {
    d: 'M14.2 34.5C13.2 34.1 9.8 33.4 8.5 31.9C7.3 30.5 6.4 27.8 6.8 25.8C7.2 23.8 9.4 21.2 11 20.1C12.5 19 14.5 20.4 15.9 19.3C17.3 18.1 18 14.7 19.5 13.2C21.1 11.7 23.1 10.1 25 10C26.9 10 29.6 11.5 31.1 12.8C32.5 14.2 32.1 17.2 33.5 18.3C34.9 19.5 38 18.7 39.4 19.8C40.8 21 41.9 23.1 42 25C42.1 26.9 41.2 29.6 40 31.3C38.8 33 38.9 34.7 34.5 35.4C30.1 36.1 17 35.5 13.6 35.5M17.9 25.1C18.7 25.8 20.5 29.8 22.4 29.1C24.4 28.4 28.3 22.1 29.5 20.7',
  },
  clock: {
    d: 'M34.4 37.7C32.3 38.2 25.8 40.9 21.8 40.4C17.8 40 13.1 38.2 10.5 35.1C8 32.1 6.2 26.1 6.6 22.1C7 18.1 9.7 13.6 12.9 11.1C16 8.6 21.2 6.9 25.3 7.2C29.4 7.6 34.8 10 37.5 13.2C40.1 16.3 41.7 21.8 41.1 25.9C40.5 30 35.8 35.6 33.9 37.7C32.1 39.9 30.6 38.5 30 38.7M23.8 13C23.9 14.9 22.9 21.7 24.2 24.3C25.5 27 30.5 28.2 31.8 29',
  },
  x: { d: 'M14.1 14Q23.6 24.3 33.8 34M33.8 13.8Q24.2 24.1 14.2 34' },
  minus: { d: 'M12.1 25.2Q24 24.6 36 24.8' },
  external: {
    d: 'M21.8 11.1Q15.9 11 10 11.1M9.8 11Q9.6 24.6 10.1 38.2M10.1 37.8Q23.6 38 37.1 38.2M37.1 37.9Q36.7 32.1 37.1 26.2M21.2 27.1Q30.2 18.3 38.9 9.2M27.1 9Q33.1 8.9 39.1 9.1M38.9 8.9Q38.6 15 39.1 21.2',
  },
  alert: {
    d: 'M10.3 13.9C12.2 12.8 18 7.8 21.9 7.2C25.8 6.6 30.6 7.8 33.6 10.2C36.7 12.6 39.6 17.7 40.3 21.7C41.1 25.7 40.4 31.2 38.1 34.4C35.9 37.6 31.1 40.3 26.9 40.9C22.8 41.5 16.5 40.5 13.3 38.2C10.1 35.8 8.2 31.1 7.7 27C7.2 22.9 9.1 16.3 10.2 13.8C11.3 11.2 13.7 11.9 14.3 11.6M24.2 13.8Q23.9 20.4 24.1 27.1',
    dots: [[24, 33.5, 2.2]],
  },
  grip: {
    d: '',
    dots: [
      [18, 13, 2.6],
      [30, 13, 2.6],
      [18, 24, 2.6],
      [30, 24, 2.6],
      [18, 35, 2.6],
      [30, 35, 2.6],
    ],
  },
};

/**
 * Hand-drawn Stop ring (the recorder's Stop button in the site's hero drawing), 96 × 96 viewBox:
 * `roughEllipse(48, 48, 44, 44, { amount: 0.6, passes: 1, seed: 64 })`.
 */
export const STOP_RING_PATH =
  'M51.9 4.1C54.8 4.9 64 6.2 69.2 9.1C74.5 12.1 79.8 17.1 83.4 21.8C87.1 26.6 89.8 32 91.1 37.7C92.5 43.5 92.8 50.3 91.7 56.3C90.6 62.2 87.9 68.5 84.4 73.4C80.8 78.3 75.7 82.5 70.5 85.6C65.3 88.7 59 91.2 53.1 92C47.2 92.8 40.7 92 35.1 90.3C29.5 88.5 24.1 85.2 19.7 81.4C15.4 77.6 11.4 72.7 8.8 67.3C6.2 61.9 4.4 55.1 4.3 49.1C4.1 43 5.6 36.3 7.9 30.9C10.2 25.4 13.8 20.4 18.1 16.3C22.4 12.2 28.1 8.2 33.7 6C39.4 3.9 47.9 3.6 51.9 3.6C56 3.5 57 5.5 58 5.8';

/** Hand-drawn ring for the collapsed dock, 64 × 64 viewBox. */
export const DOCK_RING_PATH =
  'M31.1 3.4C34.2 4.6 44.6 6.6 49.3 10.5C54.1 14.5 58.5 21.4 59.6 27.1C60.7 32.9 58.8 39.9 55.9 45C53 50.1 47.7 55.7 42.1 57.9C36.4 60 27.8 59.8 22.2 57.9C16.7 56 11.5 51.5 8.5 46.5C5.5 41.5 3.2 34 4.2 28C5.1 22 9.7 14.7 14.2 10.7C18.8 6.7 27.4 4.7 31.3 3.9C35.2 3.1 36.5 5.6 37.5 5.9';

/**
 * Inline SVG markup for a doodle (decorative: `aria-hidden`). `strokeWidth` is in viewBox units;
 * ~3 reads as a ~1.2 px pen line at 18–20 px.
 */
export function doodleSvg(name: DoodleName, opts: { className?: string; strokeWidth?: number } = {}): string {
  const { d, dots } = DOODLES[name];
  const cls = opts.className ? ` class="${opts.className}"` : '';
  const sw = opts.strokeWidth ?? 3;
  const path = d ? `<path d="${d}"/>` : '';
  const circles = (dots ?? [])
    .map(([cx, cy, r]) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor" stroke="none"/>`)
    .join('');
  return `<svg${cls} viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${path}${circles}</svg>`;
}
