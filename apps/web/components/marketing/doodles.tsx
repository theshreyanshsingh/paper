/**
 * Hand-drawn ink doodles for the marketing site (paper theme). No color: everything strokes and
 * fills with `currentColor`, so a text color class sets the ink. Shapes are wobbled from a fixed
 * seed, so the server and the browser render identical paths (no hydration mismatch).
 */
import type { CSSProperties, ReactNode, SVGProps } from 'react';

type Pt = readonly [number, number];

/** Small deterministic PRNG (mulberry32). */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const jitter = (rnd: () => number, amount: number) => (rnd() - 0.5) * 2 * amount;

/** Smooth open curve through points (Catmull-Rom converted to cubic Béziers). */
function curveThrough(points: Pt[]): string {
  const n = points.length;
  if (n < 2) return '';
  const p = (i: number) => points[Math.max(0, Math.min(n - 1, i))]!;
  let d = `M${r1(points[0]![0])} ${r1(points[0]![1])}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = p(i - 1);
    const p1 = p(i);
    const p2 = p(i + 1);
    const p3 = p(i + 2);
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C${r1(c1x)} ${r1(c1y)} ${r1(c2x)} ${r1(c2y)} ${r1(p2[0])} ${r1(p2[1])}`;
  }
  return d;
}

type Rough = { seed: number; amount?: number; passes?: 1 | 2 };

/** A straight line drawn by hand: slight bow and loose ends, optionally gone over twice. */
export function roughLine(a: Pt, b: Pt, { seed, amount = 1, passes = 2 }: Rough): string {
  const rnd = seeded(seed);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const nx = -(b[1] - a[1]) / len;
  const ny = (b[0] - a[0]) / len;
  const wobble = Math.min(2.4, 0.5 + len * 0.006) * amount;
  let d = '';
  for (let i = 0; i < passes; i++) {
    const sx = a[0] + jitter(rnd, wobble * 0.6);
    const sy = a[1] + jitter(rnd, wobble * 0.6);
    const ex = b[0] + jitter(rnd, wobble * 0.6);
    const ey = b[1] + jitter(rnd, wobble * 0.6);
    const bow = jitter(rnd, wobble * 1.3);
    const mx = (sx + ex) / 2 + nx * bow;
    const my = (sy + ey) / 2 + ny * bow;
    d += `M${r1(sx)} ${r1(sy)}Q${r1(mx)} ${r1(my)} ${r1(ex)} ${r1(ey)}`;
  }
  return d;
}

/** Hand-drawn curve through points (open). */
export function roughCurve(points: Pt[], { seed, amount = 1, passes = 1 }: Rough): string {
  const rnd = seeded(seed);
  let d = '';
  for (let i = 0; i < passes; i++) {
    d += curveThrough(
      points.map(([x, y]) => [x + jitter(rnd, amount), y + jitter(rnd, amount)] as const)
    );
  }
  return d;
}

/** Closed shape whose stroke overshoots its start a little, like a pen loop. */
function roughLoop(points: Pt[], { seed, amount = 1, passes = 2 }: Rough): string {
  const rnd = seeded(seed);
  let d = '';
  for (let i = 0; i < passes; i++) {
    const pts = points.map(([x, y]) => [x + jitter(rnd, amount), y + jitter(rnd, amount)] as const);
    const first = pts[0]!;
    const second = pts[1] ?? first;
    const overshoot: Pt = [
      first[0] + (second[0] - first[0]) * 0.35,
      first[1] + (second[1] - first[1]) * 0.35,
    ];
    d += curveThrough([
      ...pts,
      [first[0] + jitter(rnd, amount), first[1] + jitter(rnd, amount)],
      overshoot,
    ]);
  }
  return d;
}

/** Rounded rectangle drawn by hand. */
export function roughRoundRect(
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  opts: Rough
): string {
  const r = Math.max(2, Math.min(radius, w / 2, h / 2));
  const pts: Pt[] = [];
  const edge = (ax: number, ay: number, bx: number, by: number) => {
    const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 70));
    for (let i = 1; i < steps; i++)
      pts.push([ax + ((bx - ax) * i) / steps, ay + ((by - ay) * i) / steps]);
  };
  const corner = (cx: number, cy: number, a0: number) => {
    for (let k = 0; k <= 2; k++) {
      const a = a0 + (k / 2) * (Math.PI / 2);
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  };
  corner(x + r, y + r, Math.PI);
  edge(x + r, y, x + w - r, y);
  corner(x + w - r, y + r, Math.PI * 1.5);
  edge(x + w, y + r, x + w, y + h - r);
  corner(x + w - r, y + h - r, 0);
  edge(x + w - r, y + h, x + r, y + h);
  corner(x + r, y + h - r, Math.PI / 2);
  edge(x, y + h - r, x, y + r);
  return roughLoop(pts, opts);
}

/** Ellipse drawn by hand. */
export function roughEllipse(cx: number, cy: number, rx: number, ry: number, opts: Rough): string {
  const rnd = seeded(opts.seed + 7);
  const start = rnd() * Math.PI * 2;
  const count = Math.max(8, Math.round((rx + ry) / 6));
  const pts: Pt[] = [];
  for (let i = 0; i < count; i++) {
    const a = start + (i / count) * Math.PI * 2;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return roughLoop(pts, opts);
}

/** Polygon with straight hand-drawn sides. */
export function roughPolygon(points: Pt[], opts: Rough): string {
  return points
    .map((p, i) =>
      roughLine(p, points[(i + 1) % points.length]!, { ...opts, seed: opts.seed + i * 13 })
    )
    .join('');
}

/** Ease-in-out for every SMIL morph segment. */
const MORPH_SPLINE = '0.45 0 0.55 1';

/**
 * A path that keeps morphing between hand-drawn variants, like ink that hasn't dried. Every variant
 * must have the same command structure (same helper, same point count), so SMIL interpolates the
 * numbers smoothly. Reduced motion pauses it (see `Sketch`).
 */
function MorphPath({
  variants,
  dur = 6,
  ...rest
}: { variants: string[]; dur?: number } & SVGProps<SVGPathElement>) {
  const n = variants.length;
  return (
    <path d={variants[0]} {...rest}>
      <animate
        attributeName="d"
        dur={`${dur}s`}
        repeatCount="indefinite"
        calcMode="spline"
        values={[...variants, variants[0]].join(';')}
        keyTimes={Array.from({ length: n + 1 }, (_, i) =>
          i === n ? '1' : (i / n).toFixed(4)
        ).join(';')}
        keySplines={Array.from({ length: n }, () => MORPH_SPLINE).join(';')}
      />
    </path>
  );
}

/**
 * Hand-drawn ellipse that always starts at the same angle and has the same number of points, so
 * variants with different seeds morph into each other (`roughEllipse` picks a random start).
 */
function wobblyLoop(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seed: number,
  amount = 1
): string {
  const rnd = seeded(seed);
  const count = 14;
  const start = -2.3;
  const pts: Pt[] = [];
  for (let i = 0; i < count; i++) {
    const a = start + (i / count) * Math.PI * 2;
    const k = 1 + jitter(rnd, 0.035 * amount);
    pts.push([
      cx + rx * k * Math.cos(a) + jitter(rnd, amount),
      cy + ry * k * Math.sin(a) + jitter(rnd, amount),
    ]);
  }
  const first = pts[0]!;
  const second = pts[1]!;
  const end: Pt = [first[0] + jitter(rnd, amount * 1.5), first[1] - 2 + jitter(rnd, amount)];
  const overshoot: Pt = [
    first[0] + (second[0] - first[0]) * 0.4,
    first[1] - 1.5 + (second[1] - first[1]) * 0.4,
  ];
  return curveThrough([...pts, end, overshoot]);
}

type SvgProps = {
  viewBox: string;
  className?: string;
  /** Accessible name; decorative when omitted. */
  title?: string;
  strokeWidth?: number;
  children: ReactNode;
};

function InkSvg({ viewBox, className, title, strokeWidth = 2, children }: SvgProps) {
  return (
    <svg
      viewBox={viewBox}
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      style={{ fontFamily: 'inherit' }}
    >
      {children}
    </svg>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Icons (48 × 48)
 * --------------------------------------------------------------------------------------------- */

export type DoodleIconName =
  | 'mic'
  | 'transcript'
  | 'chat'
  | 'folder'
  | 'search'
  | 'install'
  | 'meeting'
  | 'sparkle'
  | 'lock'
  | 'saved'
  | 'mail'
  | 'globe'
  | 'people'
  | 'clock'
  | 'plane'
  | 'check';

const icon = { amount: 0.55, passes: 1 } as const;

function iconPaths(name: DoodleIconName): { d: string; dots?: Pt[] } {
  switch (name) {
    case 'mic':
      return {
        d:
          roughRoundRect(18, 6, 12, 22, 6, { ...icon, seed: 11 }) +
          roughCurve(
            [
              [12, 22],
              [13.5, 29],
              [18, 33.5],
              [24, 35],
              [30, 33.5],
              [34.5, 29],
              [36, 22],
            ],
            { ...icon, seed: 12 }
          ) +
          roughLine([24, 35], [24, 41], { ...icon, seed: 13 }) +
          roughLine([17, 42], [31, 42], { ...icon, seed: 14 }),
      };
    case 'transcript':
      return {
        d:
          roughRoundRect(10, 6, 28, 36, 4, { ...icon, seed: 21 }) +
          roughLine([16, 15], [32, 15], { ...icon, seed: 22 }) +
          roughLine([16, 21], [30, 21], { ...icon, seed: 23 }) +
          roughLine([16, 27], [32, 27], { ...icon, seed: 24 }) +
          roughLine([16, 33], [25, 33], { ...icon, seed: 25 }),
      };
    case 'chat':
      return {
        d:
          roughRoundRect(6, 8, 36, 24, 8, { ...icon, seed: 31 }) +
          roughCurve(
            [
              [15, 31.5],
              [13, 40],
              [23, 32],
            ],
            { ...icon, seed: 32 }
          ),
        dots: [
          [17, 20],
          [24, 20],
          [31, 20],
        ],
      };
    case 'folder':
      return {
        d:
          roughPolygon(
            [
              [6, 13],
              [18, 13],
              [22, 17],
              [42, 17],
              [42, 38],
              [6, 38],
            ],
            { ...icon, seed: 41 }
          ) + roughLine([6, 22], [42, 22], { ...icon, seed: 47 }),
      };
    case 'search':
      return {
        d:
          roughEllipse(20, 20, 11, 11, { ...icon, seed: 51 }) +
          roughLine([28.5, 28.5], [40, 40], { ...icon, seed: 52 }),
      };
    case 'install':
      return {
        d:
          roughRoundRect(6, 8, 36, 30, 4, { ...icon, seed: 61 }) +
          roughLine([6, 15], [42, 15], { ...icon, seed: 62 }) +
          roughLine([24, 20], [24, 33], { ...icon, seed: 63 }) +
          roughLine([17.5, 26.5], [30.5, 26.5], { ...icon, seed: 64 }),
      };
    case 'meeting':
      return {
        d:
          roughRoundRect(6, 8, 36, 30, 4, { ...icon, seed: 71 }) +
          roughLine([6, 15], [42, 15], { ...icon, seed: 72 }) +
          roughEllipse(17, 23.5, 3.5, 3.5, { ...icon, seed: 73 }) +
          roughEllipse(31, 23.5, 3.5, 3.5, { ...icon, seed: 74 }) +
          roughCurve(
            [
              [11.5, 33],
              [13, 29.5],
              [17, 28.5],
              [21, 29.5],
              [22.5, 33],
            ],
            { ...icon, seed: 75 }
          ) +
          roughCurve(
            [
              [25.5, 33],
              [27, 29.5],
              [31, 28.5],
              [35, 29.5],
              [36.5, 33],
            ],
            { ...icon, seed: 76 }
          ),
      };
    case 'sparkle':
      return { d: 'M24 6Q25.5 22.5 42 24Q25.5 25.5 24 42Q22.5 25.5 6 24Q22.5 22.5 24 6Z' };
    case 'lock':
      return {
        d:
          roughRoundRect(11, 21, 26, 20, 4, { ...icon, seed: 81 }) +
          roughCurve(
            [
              [16, 21],
              [16, 14.5],
              [19.5, 9.5],
              [24, 8.5],
              [28.5, 9.5],
              [32, 14.5],
              [32, 21],
            ],
            { ...icon, seed: 82 }
          ) +
          roughLine([24, 28], [24, 34], { ...icon, seed: 83 }),
      };
    case 'saved':
      return {
        d:
          roughCurve(
            [
              [14, 35],
              [8, 32],
              [7, 25.5],
              [11, 20.5],
              [16, 19.5],
              [19, 13.5],
              [25, 10.5],
              [31, 12.5],
              [34, 18.5],
              [39, 19.5],
              [42, 25.5],
              [40, 31.5],
              [34.5, 35],
              [14, 35],
            ],
            { ...icon, seed: 91 }
          ) +
          roughCurve(
            [
              [18, 25],
              [22, 29],
              [30, 20.5],
            ],
            { ...icon, seed: 92 }
          ),
      };
    case 'mail':
      return {
        d:
          roughRoundRect(6, 11, 36, 26, 3, { ...icon, seed: 101 }) +
          roughCurve(
            [
              [7.5, 13],
              [24, 26],
              [40.5, 13],
            ],
            { ...icon, seed: 102 }
          ),
      };
    case 'globe':
      return {
        d:
          roughEllipse(24, 24, 17, 17, { ...icon, seed: 111 }) +
          roughEllipse(24, 24, 7, 17, { ...icon, seed: 112 }) +
          roughLine([7.5, 24], [40.5, 24], { ...icon, seed: 113 }),
      };
    case 'people':
      return {
        d:
          roughEllipse(18, 17, 6, 6, { ...icon, seed: 121 }) +
          roughCurve(
            [
              [7, 38],
              [9, 30],
              [18, 26.5],
              [27, 30],
              [29, 38],
            ],
            { ...icon, seed: 122 }
          ) +
          roughEllipse(33, 19, 5, 5, { ...icon, seed: 123 }) +
          roughCurve(
            [
              [31, 27.5],
              [37, 27.5],
              [40.5, 31.5],
              [41.5, 37],
            ],
            { ...icon, seed: 124 }
          ),
      };
    case 'clock':
      return {
        d:
          roughEllipse(24, 24, 17, 17, { ...icon, seed: 131 }) +
          roughCurve(
            [
              [24, 13],
              [24, 24],
              [31.5, 28.5],
            ],
            { ...icon, seed: 132 }
          ),
      };
    case 'plane':
      return {
        d:
          roughPolygon(
            [
              [6, 22],
              [42, 8],
              [29, 40],
              [22, 28],
            ],
            { ...icon, seed: 141 }
          ) +
          roughLine([22, 28], [42, 8], { ...icon, seed: 146 }) +
          roughCurve(
            [
              [22, 28],
              [21, 36],
              [26.5, 32.5],
            ],
            { ...icon, seed: 147 }
          ),
      };
    case 'check':
      return {
        d: roughCurve(
          [
            [10, 25],
            [19, 34],
            [38, 14],
          ],
          { amount: 0.6, passes: 1, seed: 151 }
        ),
      };
  }
}

export function DoodleIcon({
  name,
  className,
  title,
}: {
  name: DoodleIconName;
  className?: string;
  title?: string;
}) {
  const { d, dots } = iconPaths(name);
  return (
    <InkSvg viewBox="0 0 48 48" className={className} title={title} strokeWidth={2.2}>
      <path d={d} />
      {dots?.map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={1.8} fill="currentColor" stroke="none" />
      ))}
    </InkSvg>
  );
}

/** Wavy hand-drawn underline; stretch it under a word with absolute positioning. Add `scribble-in` to draw it on load. */
export function ScribbleUnderline({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 200 14"
      preserveAspectRatio="none"
      className={className}
      aria-hidden
      fill="none"
      stroke="currentColor"
    >
      <path
        d={roughCurve(
          [
            [3, 9],
            [45, 5.5],
            [95, 8],
            [145, 4.5],
            [197, 7],
          ],
          { seed: 201, amount: 0.8, passes: 1 }
        )}
        pathLength={1}
        strokeWidth={2.8}
        strokeLinecap="round"
      />
      <path
        d={roughCurve(
          [
            [18, 12],
            [80, 9.5],
            [150, 11],
            [188, 9.5],
          ],
          { seed: 202, amount: 0.8, passes: 1 }
        )}
        pathLength={1}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Loose hand-drawn loop around a word or two; position it absolutely over the text. It keeps wobbling like wet ink. */
export function CircleScribble({ className, seed = 231 }: { className?: string; seed?: number }) {
  return (
    <svg
      viewBox="0 0 120 44"
      preserveAspectRatio="none"
      className={className}
      aria-hidden
      fill="none"
      stroke="currentColor"
    >
      <MorphPath
        variants={[0, 1, 2].map((i) => wobblyLoop(60, 22, 56, 18, seed + i * 17, 1.3))}
        dur={7}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Curvy hand-drawn arrow pointing right (connects the "how it works" steps); it sways like wet ink. */
export function DoodleArrow({ className }: { className?: string }) {
  const variant = (k: number) =>
    roughCurve(
      [
        [4, 26],
        [22, 12],
        [44, 10],
        [62, 18],
        [74, 24],
      ],
      { seed: 211 + k * 31, amount: 0.9 }
    ) +
    roughLine([74, 24], [64, 27], { seed: 212 + k * 31, amount: 0.4, passes: 1 }) +
    roughLine([74, 24], [69, 15], { seed: 213 + k * 31, amount: 0.4, passes: 1 });
  return (
    <InkSvg viewBox="0 0 80 40" className={className} strokeWidth={2}>
      <MorphPath variants={[variant(0), variant(1), variant(2)]} dur={5} />
    </InkSvg>
  );
}

/** Paper plane with a looping dashed trail (final call to action). The plane floats; the trail flows and bends. */
export function PlaneDoodle({ className }: { className?: string }) {
  const trail = (k: number) =>
    roughCurve(
      [
        [8, 104],
        [40, 92],
        [70, 70],
        [72, 44],
        [52, 40],
        [50, 62],
        [80, 74],
        [120, 66],
        [150, 52],
      ],
      { seed: 221 + k * 13, amount: 2.2 }
    );
  return (
    <InkSvg viewBox="0 0 240 120" className={className} strokeWidth={2}>
      <MorphPath
        variants={[trail(0), trail(1), trail(2)]}
        dur={6}
        strokeDasharray="5 8"
        className="sketch-flow text-neutral-400"
      />
      <g className="sketch-float">
        <g transform="translate(150 14) scale(1.6)">
          <path d={iconPaths('plane').d} strokeWidth={1.4} />
        </g>
      </g>
    </InkSvg>
  );
}

/**
 * Gooey ink pool: blobs are blurred together and the blur is thresholded back to a sharp edge, so
 * they merge and split as they drift. Purely decorative; `id` must be unique on the page.
 */
export function InkBlobs({ id, className }: { id: string; className?: string }) {
  const blobs = [
    { cx: 120, cy: 120, r: 54, dx: 6, dy: -8, s: 1.06, dur: 11, delay: 0 },
    { cx: 70, cy: 96, r: 26, dx: 34, dy: 18, s: 0.9, dur: 7.5, delay: -2 },
    { cx: 176, cy: 92, r: 22, dx: -40, dy: 22, s: 1.15, dur: 8.5, delay: -4 },
    { cx: 150, cy: 182, r: 28, dx: -18, dy: -44, s: 0.85, dur: 9.5, delay: -1 },
    { cx: 64, cy: 168, r: 16, dx: 40, dy: -30, s: 1.2, dur: 6.5, delay: -3 },
  ];
  return (
    <svg viewBox="0 0 240 240" className={className} aria-hidden>
      <defs>
        <filter
          id={id}
          x="-30%"
          y="-30%"
          width="160%"
          height="160%"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur in="SourceGraphic" stdDeviation="10" />
          <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10" />
        </filter>
      </defs>
      <g filter={`url(#${id})`} fill="currentColor">
        {blobs.map((b) => (
          <circle
            key={`${b.cx}-${b.cy}`}
            className="ink-blob"
            cx={b.cx}
            cy={b.cy}
            r={b.r}
            style={
              {
                '--dx': `${b.dx}px`,
                '--dy': `${b.dy}px`,
                '--s': b.s,
                '--dur': `${b.dur}s`,
                '--delay': `${b.delay}s`,
              } as CSSProperties
            }
          />
        ))}
      </g>
    </svg>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Illustrations
 * --------------------------------------------------------------------------------------------- */

const big = { amount: 1, passes: 2 } as const;
const fine = { amount: 0.6, passes: 1 } as const;

/** Text inside an ink illustration (no stroke, filled with the current color). */
function Label({
  x,
  y,
  size = 14,
  weight = 400,
  muted = false,
  children,
  anchor,
}: {
  x: number;
  y: number;
  size?: number;
  weight?: number;
  muted?: boolean;
  children: ReactNode;
  anchor?: 'start' | 'end' | 'middle';
}) {
  return (
    <text
      x={x}
      y={y}
      fontSize={size}
      fontWeight={weight}
      textAnchor={anchor}
      fill="currentColor"
      stroke="none"
      className={muted ? 'text-neutral-500' : undefined}
    >
      {children}
    </text>
  );
}

/** Paper clip holding the notes sheet (hand-drawn wire loop). */
const paperclip = roughCurve(
  [
    [721, 62],
    [721, 34],
    [723.5, 29],
    [726, 34],
    [726, 74],
    [721.5, 80],
    [717, 74],
    [717, 27],
    [722, 19],
    [730, 23],
    [731, 30],
    [731, 56],
  ],
  { amount: 0.4, passes: 1, seed: 90 }
);

/**
 * Left: a Meet call in Chrome with the Paper recorder running (timer, level, Stop, status, as in the
 * extension). Right: the notes Paper writes after the call (summary, action items, decisions,
 * timestamped transcript). There is no live transcript during the call, so none is drawn there.
 */
export function HeroDoodle({
  className,
  variant = 'full',
}: {
  className?: string;
  variant?: 'full' | 'sheet';
}) {
  const full = variant === 'full';
  const tiles = [
    { x: 24, y: 76, name: 'Maya', speaking: true },
    { x: 220, y: 76, name: 'Daniel' },
    { x: 24, y: 298, name: 'Priya' },
    { x: 220, y: 298, name: 'You' },
  ];
  const levels = [10, 18, 24, 14, 20];
  const actions = ['Send the revised quote', 'Book the security review', 'Share the Q3 roadmap'];
  const decisions = ['Annual pricing stays the same', 'Pilot starts on May 1'];
  const transcript = [
    { t: '00:12', w: [196, 128] },
    { t: '00:47', w: [180, 96] },
    { t: '01:31', w: [200, 150] },
  ];
  return (
    <InkSvg
      // On phones only the notes sheet is shown (cropped viewBox) so its text stays legible.
      viewBox={full ? '0 0 1000 600' : '660 4 354 576'}
      className={className}
      title={
        full
          ? 'Paper recording a Google Meet call in Chrome, then the meeting notes it writes after the call'
          : 'Meeting notes Paper writes after a call: summary, action items, key decisions, and transcript'
      }
      strokeWidth={2}
    >
      {full ? (
        <>
          {/* browser window */}
          <path d={roughRoundRect(6, 6, 636, 520, 18, { ...big, seed: 1 })} />
          <path d={roughLine([6, 58], [642, 58], { ...big, seed: 2 })} />
          {[30, 50, 70].map((cx, i) => (
            <path key={cx} d={roughEllipse(cx, 32, 5, 5, { ...fine, seed: 3 + i })} />
          ))}
          <g className="text-neutral-400">
            <path d={roughRoundRect(94, 19, 300, 26, 13, { ...fine, seed: 7 })} />
          </g>
          <Label x={112} y={37} size={13} muted>
            meet.google.com/ndq-wxyz-kpt
          </Label>

          {/* meeting tiles */}
          {tiles.map((t, i) => (
            <g key={t.name}>
              <path d={roughRoundRect(t.x, t.y, 184, 210, 14, { ...big, seed: 20 + i * 5 })} />
              <path d={roughEllipse(t.x + 92, t.y + 80, 24, 26, { ...fine, seed: 21 + i * 5 })} />
              <path
                d={roughCurve(
                  [
                    [t.x + 44, t.y + 166],
                    [t.x + 56, t.y + 134],
                    [t.x + 92, t.y + 122],
                    [t.x + 128, t.y + 134],
                    [t.x + 140, t.y + 166],
                  ],
                  { ...fine, seed: 22 + i * 5 }
                )}
              />
              {t.speaking ? (
                <path
                  d={
                    roughCurve(
                      [
                        [t.x + 124, t.y + 66],
                        [t.x + 131, t.y + 80],
                        [t.x + 124, t.y + 94],
                      ],
                      { ...fine, seed: 23 + i * 5 }
                    ) +
                    roughCurve(
                      [
                        [t.x + 134, t.y + 56],
                        [t.x + 144, t.y + 80],
                        [t.x + 134, t.y + 104],
                      ],
                      { ...fine, seed: 24 + i * 5 }
                    )
                  }
                />
              ) : null}
              <Label x={t.x + 14} y={t.y + 194} size={13} weight={500}>
                {t.name}
              </Label>
            </g>
          ))}

          {/* Paper recorder panel */}
          <path d={roughRoundRect(420, 76, 204, 432, 16, { ...big, seed: 60 })} />
          <Label x={440} y={110} size={20} weight={700}>
            Paper
          </Label>
          <path d={roughRoundRect(440, 128, 164, 36, 18, { ...fine, seed: 61 })} />
          <circle
            className="sketch-blink"
            cx={458}
            cy={146}
            r={5}
            fill="currentColor"
            stroke="none"
          />
          <Label x={472} y={151} size={15} weight={600}>
            24:18
          </Label>
          {levels.map((h, i) => (
            <path
              key={i}
              className="sketch-bob"
              style={{ ['--bob' as string]: `${i * 140}ms` }}
              d={roughLine([548 + i * 10, 146 - h / 2], [548 + i * 10, 146 + h / 2], {
                amount: 0.3,
                passes: 1,
                seed: 70 + i,
              })}
            />
          ))}
          <path d={roughEllipse(522, 236, 44, 44, { ...fine, seed: 64 })} />
          <rect x={508} y={222} width={28} height={28} rx={6} fill="currentColor" stroke="none" />
          <Label x={522} y={306} size={12} muted anchor="middle">
            Audio only
          </Label>
          {[
            { k: 'STATE', v: 'Recording live', y: 326 },
            { k: 'CAPTURE', v: 'Saved as you go', y: 388 },
          ].map((p, i) => (
            <g key={p.k}>
              <path d={roughRoundRect(436, p.y, 172, 52, 12, { ...fine, seed: 65 + i })} />
              <Label x={450} y={p.y + 20} size={10} weight={600} muted>
                {p.k}
              </Label>
              <Label x={450} y={p.y + 40} size={14} weight={500}>
                {p.v}
              </Label>
            </g>
          ))}
          <g transform="translate(438 460) scale(0.55)">
            <path d={iconPaths('saved').d} strokeWidth={3.4} />
          </g>
          <Label x={470} y={481} size={12} muted>
            Saved on this computer
          </Label>

          {/* after the call */}
          <MorphPath
            dur={6}
            variants={[0, 1, 2].map(
              (k) =>
                roughCurve(
                  [
                    [540, 540],
                    [582, 574],
                    [640, 576],
                    [690, 548],
                  ],
                  { amount: 1.6, passes: 1, seed: 95 + k * 7 }
                ) +
                roughLine([690, 548], [676, 548], { amount: 0.3, passes: 1, seed: 96 + k * 7 }) +
                roughLine([690, 548], [683, 560], { amount: 0.3, passes: 1, seed: 97 + k * 7 })
            )}
          />
          <Label x={566} y={596} size={14} muted>
            after the call
          </Label>
        </>
      ) : null}

      {/* the notes sheet, swaying gently from its paper clip */}
      <g className="sketch-sway">
        <g transform="rotate(2 838 300)">
          <path d="M690 40H952L986 74V560H690Z" fill="#fff" stroke="none" />
          <path
            d={roughPolygon(
              [
                [690, 40],
                [952, 40],
                [986, 74],
                [986, 560],
                [690, 560],
              ],
              { ...big, seed: 80 }
            )}
          />
          <path
            d={
              roughLine([952, 40], [952, 74], { ...fine, seed: 86 }) +
              roughLine([952, 74], [986, 74], { ...fine, seed: 87 })
            }
          />
          <path d={paperclip} strokeWidth={1.8} />
          <Label x={712} y={100} size={17} weight={700}>
            Weekly sync with Acme
          </Label>
          <Label x={712} y={122} size={12} muted>
            Tue · 52 min
          </Label>

          <Label x={712} y={158} size={10} weight={600} muted>
            GENERAL SUMMARY
          </Label>
          <path
            d={
              roughLine([712, 178], [952, 178], { ...fine, seed: 100 }) +
              roughLine([712, 196], [902, 196], { ...fine, seed: 101 })
            }
          />

          <Label x={712} y={234} size={10} weight={600} muted>
            ACTION ITEMS
          </Label>
          {actions.map((a, i) => {
            const y = 260 + i * 28;
            return (
              <g key={a}>
                <path
                  d={roughRoundRect(712, y - 12, 14, 14, 3, {
                    amount: 0.3,
                    passes: 1,
                    seed: 110 + i,
                  })}
                />
                {i === 0 ? (
                  <path
                    d={roughCurve(
                      [
                        [714.5, y - 5],
                        [718.5, y - 1],
                        [725, y - 10],
                      ],
                      { amount: 0.3, passes: 1, seed: 115 }
                    )}
                  />
                ) : null}
                <Label x={736} y={y} size={13}>
                  {a}
                </Label>
              </g>
            );
          })}

          <Label x={712} y={354} size={10} weight={600} muted>
            KEY DECISIONS
          </Label>
          {decisions.map((d, i) => {
            const y = 380 + i * 26;
            return (
              <g key={d}>
                <circle cx={716} cy={y - 4} r={2.5} fill="currentColor" stroke="none" />
                <Label x={728} y={y} size={13}>
                  {d}
                </Label>
              </g>
            );
          })}

          <Label x={712} y={444} size={10} weight={600} muted>
            TRANSCRIPT
          </Label>
          {transcript.map((row, i) => {
            const y = 470 + i * 30;
            return (
              <g key={row.t}>
                <Label x={712} y={y} size={12} muted>
                  {row.t}
                </Label>
                <path
                  d={
                    roughLine([756, y - 4], [756 + row.w[0]!, y - 4], {
                      ...fine,
                      seed: 120 + i * 2,
                    }) +
                    roughLine([756, y + 10], [756 + row.w[1]!, y + 10], {
                      ...fine,
                      seed: 121 + i * 2,
                    })
                  }
                />
              </g>
            );
          })}
        </g>
      </g>
    </InkSvg>
  );
}

/** Ask Paper about a meeting: question, grounded answer with timestamps, follow-up box. */
export function AssistantDoodle({ className }: { className?: string }) {
  const answers = [
    'Annual pricing stays the same',
    'Volume discount above 50 seats',
    'Daniel sends the quote by Friday',
  ];
  return (
    <InkSvg
      viewBox="0 0 560 420"
      className={className}
      title="Asking Paper what was agreed in a meeting"
      strokeWidth={2}
    >
      <path d={roughRoundRect(6, 6, 548, 408, 18, { ...big, seed: 301 })} />
      <Label x={30} y={44} size={16} weight={700}>
        Ask Paper
      </Label>
      <Label x={30} y={66} size={12} muted>
        Weekly sync with Acme · 52 min
      </Label>
      <g className="text-neutral-400">
        <path d={roughLine([24, 84], [536, 84], { ...fine, seed: 302 })} />
      </g>

      <path d={roughRoundRect(246, 102, 286, 44, 14, { ...fine, seed: 303 })} />
      <Label x={264} y={129} size={14}>
        What did we agree on pricing?
      </Label>

      <path d={roughRoundRect(28, 166, 452, 172, 14, { ...big, seed: 304 })} />
      <Label x={50} y={198} size={14} weight={600}>
        Here is what was agreed:
      </Label>
      <Label x={50} y={322} size={12} muted>
        From the call transcript
      </Label>
      {answers.map((a, i) => {
        const y = 234 + i * 34;
        return (
          <g key={a}>
            <g transform={`translate(46 ${y - 15}) scale(0.42)`}>
              <path d={iconPaths('check').d} strokeWidth={4.5} />
            </g>
            <Label x={74} y={y} size={14}>
              {a}
            </Label>
          </g>
        );
      })}
      <g transform="translate(486 160) scale(0.55)">
        <path d={iconPaths('sparkle').d} strokeWidth={3} />
      </g>

      <path d={roughRoundRect(28, 356, 504, 42, 21, { ...fine, seed: 320 })} />
      <Label x={50} y={382} size={14} muted>
        Ask a follow-up…
      </Label>
      <path
        d={
          roughLine([488, 377], [512, 377], { ...fine, seed: 321 }) +
          roughLine([512, 377], [504, 369], { ...fine, seed: 322 }) +
          roughLine([512, 377], [504, 385], { ...fine, seed: 323 })
        }
      />
    </InkSvg>
  );
}

/** Workspaces sidebar with a search across past meetings. */
export function WorkspaceDoodle({ className }: { className?: string }) {
  const spaces = ['Sales', 'Hiring', 'Product'];
  const meetings = [
    { t: 'Acme renewal call', m: 'Tue · 38 min' },
    { t: 'Weekly sync with Acme', m: 'Mon · 52 min' },
    { t: 'Acme security review', m: 'Fri · 27 min' },
    { t: 'Acme kickoff', m: 'Thu · 61 min' },
  ];
  return (
    <InkSvg
      viewBox="0 0 560 420"
      className={className}
      title="Meetings filed into workspaces and found by name"
      strokeWidth={2}
    >
      <path d={roughRoundRect(6, 6, 548, 408, 18, { ...big, seed: 401 })} />
      <path d={roughLine([172, 22], [172, 398], { ...big, seed: 402 })} />

      <Label x={26} y={48} size={12} weight={600} muted>
        WORKSPACES
      </Label>
      {spaces.map((s, i) => {
        const y = 88 + i * 42;
        return (
          <g key={s}>
            <g transform={`translate(24 ${y - 17}) scale(0.48)`}>
              <path d={iconPaths('folder').d} strokeWidth={4} />
            </g>
            <Label x={56} y={y} size={14} weight={i === 0 ? 600 : 400}>
              {s}
            </Label>
          </g>
        );
      })}
      <path d={roughEllipse(90, 82, 74, 20, { amount: 1.2, passes: 1, seed: 403 })} />
      <Label x={26} y={386} size={13} muted>
        + New workspace
      </Label>

      <path d={roughRoundRect(194, 22, 340, 40, 20, { ...fine, seed: 404 })} />
      <g transform="translate(206 30) scale(0.5)">
        <path d={iconPaths('search').d} strokeWidth={4} />
      </g>
      <Label x={238} y={47} size={14}>
        acme
      </Label>

      <Label x={196} y={98} size={12} weight={600} muted>
        MEETINGS
      </Label>
      {meetings.map((m, i) => {
        const y = 132 + i * 64;
        return (
          <g key={m.t}>
            <Label x={196} y={y} size={15} weight={600}>
              {m.t}
            </Label>
            <Label x={196} y={y + 21} size={12} muted>
              {m.m}
            </Label>
            {i < meetings.length - 1 ? (
              <g className="text-neutral-300">
                <path d={roughLine([194, y + 38], [534, y + 38], { ...fine, seed: 410 + i })} />
              </g>
            ) : null}
          </g>
        );
      })}
    </InkSvg>
  );
}

/** Full-width hand-drawn rule (section and footer dividers). */
export function DoodleRule({ className, seed = 501 }: { className?: string; seed?: number }) {
  return (
    <svg
      viewBox="0 0 1200 10"
      preserveAspectRatio="none"
      className={className}
      aria-hidden
      fill="none"
      stroke="currentColor"
    >
      <path
        d={roughCurve(
          [
            [2, 5],
            [300, 4],
            [600, 6.5],
            [900, 4.5],
            [1198, 5.5],
          ],
          { seed, amount: 1, passes: 1 }
        )}
        strokeWidth={1.5}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
