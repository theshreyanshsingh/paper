'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Longest a whole illustration takes to sketch, however many strokes it has. */
const MAX_SEQUENCE_MS = 1800;
const MAX_STEP_MS = 55;

/**
 * Draws the hand-drawn SVG ink inside it like a pen when it scrolls into view (see the sketch rules
 * in globals.css). Strokes go in document order, so an illustration draws the way it is written:
 * outline first, then details, then labels.
 */
export function Sketch({
  children,
  className,
  delayMs = 0,
  as: Tag = 'div',
}: {
  children: ReactNode;
  className?: string;
  /** Extra wait before the first stroke (e.g. to let a section's entrance settle). */
  delayMs?: number;
  as?: 'div' | 'span' | 'li' | 'article';
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const items = Array.from(
      el.querySelectorAll<SVGElement | HTMLElement>(
        'svg path, svg text, svg circle, svg rect, .sketch-fade, .sketch-strike'
      )
    );
    const step = items.length > 0 ? Math.min(MAX_STEP_MS, MAX_SEQUENCE_MS / items.length) : 0;
    items.forEach((node, i) => {
      if (node instanceof SVGPathElement) {
        // Dashed and non-scaling strokes keep their own look and fade in instead of drawing on.
        const stroked =
          node.getAttribute('stroke') !== 'none' &&
          !node.hasAttribute('stroke-dasharray') &&
          !node.hasAttribute('vector-effect');
        if (stroked) node.setAttribute('pathLength', '1');
      }
      node.style.setProperty('--sketch-delay', `${Math.round(delayMs + i * step)}ms`);
    });

    // SMIL morphs (wet-ink wobble) ignore CSS media queries: freeze them on their first frame.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.querySelectorAll('svg').forEach((svg) => svg.pauseAnimations());
    }

    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setDrawn(true);
          io.disconnect();
        }
      },
      { threshold: 0.2, rootMargin: '0px 0px -8% 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [delayMs]);

  return (
    <Tag ref={ref as never} className={className} data-sketch={drawn ? 'drawn' : 'armed'}>
      {children}
    </Tag>
  );
}
