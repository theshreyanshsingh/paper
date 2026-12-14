import { useId } from 'react';

/**
 * Colorful feature tiles for the marketing page: a gradient rounded square with a flat white icon.
 * Pure SVG — gradients only, no shadows or blur filters.
 */

export type GlyphTone = 'violet' | 'orange' | 'teal' | 'pink' | 'blue' | 'lime';
export type GlyphIcon = 'mic' | 'lines' | 'chat' | 'folder' | 'puzzle' | 'tab';

export const glyphPalette: Record<GlyphTone, { light: string; mid: string; dark: string; tint: string }> = {
  violet: { light: '#c9b8ff', mid: '#8b6cff', dark: '#5b3fd6', tint: 'rgba(139,108,255,0.16)' },
  orange: { light: '#ffc27a', mid: '#ff7a1a', dark: '#e2510b', tint: 'rgba(255,122,26,0.15)' },
  teal: { light: '#9ff0de', mid: '#2fc7a6', dark: '#13917a', tint: 'rgba(47,199,166,0.16)' },
  pink: { light: '#ffb8d2', mid: '#ff5c95', dark: '#d6336f', tint: 'rgba(255,92,149,0.15)' },
  blue: { light: '#a9cbff', mid: '#4d8dff', dark: '#2a5fd6', tint: 'rgba(77,141,255,0.16)' },
  lime: { light: '#dcf59a', mid: '#9bd33a', dark: '#6a9e1a', tint: 'rgba(155,211,58,0.18)' },
};

const stroke = {
  fill: 'none',
  stroke: 'white',
  strokeWidth: 6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

function Icon({ icon }: { icon: GlyphIcon }) {
  switch (icon) {
    case 'mic':
      return (
        <g>
          <rect x="49" y="28" width="22" height="38" rx="11" fill="white" />
          <path {...stroke} d="M39 58a21 21 0 0 0 42 0M60 79v13M49 92h22" />
        </g>
      );
    case 'lines':
      return (
        <g>
          <path {...stroke} d="M34 40h52M34 54h40M34 68h48M34 82h28" />
        </g>
      );
    case 'chat':
      return (
        <g>
          <path d="M30 34h60a8 8 0 0 1 8 8v30a8 8 0 0 1-8 8H58l-16 13V80H30a8 8 0 0 1-8-8V42a8 8 0 0 1 8-8z" fill="white" />
          <circle cx="45" cy="57" r="4.5" fill="#16181f" />
          <circle cx="60" cy="57" r="4.5" fill="#16181f" />
          <circle cx="75" cy="57" r="4.5" fill="#16181f" />
        </g>
      );
    case 'folder':
      return (
        <g>
          <path d="M28 36h22l8 8h34a6 6 0 0 1 6 6v36a6 6 0 0 1-6 6H28a6 6 0 0 1-6-6V42a6 6 0 0 1 6-6z" fill="white" />
          <path d="M34 62h38M34 74h24" stroke="#16181f" strokeWidth="5" strokeLinecap="round" opacity="0.55" />
        </g>
      );
    case 'puzzle':
      return (
        <path
          {...stroke}
          d="M36 44h14a8 8 0 1 1 16 0h14v14a8 8 0 1 0 0 16v14H66a8 8 0 1 0-16 0H36V74a8 8 0 1 1 0-16z"
        />
      );
    case 'tab':
      return (
        <g>
          <rect {...stroke} x="26" y="34" width="68" height="52" rx="8" />
          <path {...stroke} d="M26 48h68" />
          <circle cx="60" cy="68" r="9" fill="#ef4444" stroke="white" strokeWidth="4" />
        </g>
      );
  }
}

export function FeatureGlyph({
  tone = 'violet',
  icon,
  className,
}: {
  tone?: GlyphTone;
  icon: GlyphIcon;
  className?: string;
}) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const c = glyphPalette[tone];
  return (
    <svg viewBox="0 0 120 120" className={className} aria-hidden>
      <defs>
        <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={c.light} />
          <stop offset="0.55" stopColor={c.mid} />
          <stop offset="1" stopColor={c.dark} />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="112" height="112" rx="30" fill={`url(#${id}-g)`} />
      <ellipse cx="38" cy="22" rx="20" ry="6" fill="white" opacity="0.3" transform="rotate(-18 38 22)" />
      <Icon icon={icon} />
    </svg>
  );
}
