import { useId } from 'react';

/**
 * Paper's mascot: a little sheet of paper (folded corner) with a visor face.
 * Flat SVG — gradients only, no shadows/blur filters. Eyes blink via `.paper-blink` (globals.css).
 */

export type MascotTone = 'violet' | 'orange' | 'teal' | 'pink' | 'blue' | 'lime';
export type MascotProp = 'mic' | 'lines' | 'chat' | 'folder' | 'none';

export const mascotPalette: Record<MascotTone, { light: string; mid: string; dark: string; eye: string; tint: string }> = {
  violet: { light: '#c9b8ff', mid: '#8b6cff', dark: '#5b3fd6', eye: '#d9ccff', tint: 'rgba(139,108,255,0.16)' },
  orange: { light: '#ffc27a', mid: '#ff7a1a', dark: '#e2510b', eye: '#ffd9a8', tint: 'rgba(255,122,26,0.15)' },
  teal: { light: '#9ff0de', mid: '#2fc7a6', dark: '#13917a', eye: '#c8fff1', tint: 'rgba(47,199,166,0.16)' },
  pink: { light: '#ffb8d2', mid: '#ff5c95', dark: '#d6336f', eye: '#ffd3e3', tint: 'rgba(255,92,149,0.15)' },
  blue: { light: '#a9cbff', mid: '#4d8dff', dark: '#2a5fd6', eye: '#cfe1ff', tint: 'rgba(77,141,255,0.16)' },
  lime: { light: '#dcf59a', mid: '#9bd33a', dark: '#6a9e1a', eye: '#eefbc9', tint: 'rgba(155,211,58,0.18)' },
};

type Props = {
  tone?: MascotTone;
  prop?: MascotProp;
  className?: string;
  /** Accessible label; omit for decorative use. */
  label?: string;
};

export function PaperMascot({ tone = 'violet', prop = 'none', className, label }: Props) {
  const raw = useId();
  const id = raw.replace(/[^a-zA-Z0-9_-]/g, '');
  const c = mascotPalette[tone];
  const body = `${id}-body`;
  const visor = `${id}-visor`;

  return (
    <svg
      viewBox="0 0 120 120"
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <defs>
        <linearGradient id={body} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={c.light} />
          <stop offset="0.55" stopColor={c.mid} />
          <stop offset="1" stopColor={c.dark} />
        </linearGradient>
        <radialGradient id={visor} cx="0.5" cy="0.3" r="0.85">
          <stop offset="0" stopColor="#1f2232" />
          <stop offset="1" stopColor="#07080d" />
        </radialGradient>
      </defs>

      {/* antenna */}
      <line x1="60" y1="16" x2="60" y2="6" stroke={c.dark} strokeWidth="4" strokeLinecap="round" />
      <circle cx="60" cy="5" r="5" fill={c.light} />

      {/* sheet body with folded corner */}
      <path
        d="M26 16h52l20 20v58a14 14 0 0 1-14 14H26a14 14 0 0 1-14-14V30a14 14 0 0 1 14-14z"
        fill={`url(#${body})`}
      />
      <path d="M78 16v12a8 8 0 0 0 8 8h12z" fill={c.light} opacity="0.85" />
      {/* highlight */}
      <ellipse cx="34" cy="28" rx="12" ry="4.5" fill="white" opacity="0.35" transform="rotate(-24 34 28)" />

      {/* visor + face */}
      <rect x="22" y="40" width="66" height="44" rx="18" fill={`url(#${visor})`} />
      <g className="paper-blink">
        <rect x="36" y="53" width="9" height="15" rx="4.5" fill={c.eye} />
        <rect x="65" y="53" width="9" height="15" rx="4.5" fill={c.eye} />
      </g>
      <path d="M50 74q5 4 10 0" stroke={c.eye} strokeWidth="2.6" fill="none" strokeLinecap="round" />
      <g fill="#ff7aa8" opacity="0.6">
        <circle cx="29" cy="76" r="4" />
        <circle cx="81" cy="76" r="4" />
      </g>

      {/* role prop */}
      {prop === 'mic' ? (
        <g>
          <rect x="92" y="70" width="16" height="24" rx="8" fill="#16181f" />
          <rect x="95" y="74" width="10" height="11" rx="5" fill="#ef4444" />
          <path d="M100 94v8m-6 0h12" stroke="#16181f" strokeWidth="3" strokeLinecap="round" />
        </g>
      ) : prop === 'lines' ? (
        <g>
          <rect x="22" y="92" width="40" height="5" rx="2.5" fill="white" opacity="0.75" />
          <rect x="66" y="92" width="22" height="5" rx="2.5" fill="white" opacity="0.5" />
          <rect x="22" y="100" width="28" height="5" rx="2.5" fill="white" opacity="0.5" />
        </g>
      ) : prop === 'chat' ? (
        <g>
          <path d="M86 64h24a6 6 0 0 1 6 6v14a6 6 0 0 1-6 6h-14l-8 7v-7h-2a6 6 0 0 1-6-6V70a6 6 0 0 1 6-6z" fill="#16181f" />
          <circle cx="94" cy="77" r="2.4" fill={c.eye} />
          <circle cx="101" cy="77" r="2.4" fill={c.eye} />
          <circle cx="108" cy="77" r="2.4" fill={c.eye} />
        </g>
      ) : prop === 'folder' ? (
        <g>
          <path d="M86 78h10l4 4h12a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H86a4 4 0 0 1-4-4V82a4 4 0 0 1 4-4z" fill="#16181f" />
          <rect x="88" y="90" width="22" height="4" rx="2" fill={c.eye} />
          <rect x="88" y="97" width="14" height="4" rx="2" fill={c.eye} opacity="0.7" />
        </g>
      ) : null}
    </svg>
  );
}
