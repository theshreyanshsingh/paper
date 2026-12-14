'use client';

import { useMotionValue, useSpring } from 'framer-motion';
import { useLayoutEffect } from 'react';

type Props = { children: React.ReactNode };

/** Same-page anchor (`#faq`, `/#faq`) whose target exists in this document, or null. */
function sameDocumentTarget(a: HTMLAnchorElement): { hash: string; el: HTMLElement } | null {
  if (a.target && a.target !== '_self') return null;
  if (a.hasAttribute('download')) return null;
  const url = new URL(a.href, window.location.href);
  if (url.origin !== window.location.origin || url.pathname !== window.location.pathname) return null;
  if (url.search !== window.location.search) return null;
  if (url.hash.length < 2) return null;
  let id: string;
  try {
    id = decodeURIComponent(url.hash.slice(1));
  } catch {
    return null;
  }
  const el = document.getElementById(id);
  return el ? { hash: url.hash, el } : null;
}

/**
 * Smooth wheel scrolling for the landing page, plus in-page anchor links that glide to their
 * section. Any scroll the spring did not make (keyboard, scrollbar, find-in-page, a jump to a
 * `#hash` after navigating here) moves the spring there at once, so it never drags the page back.
 */
export function LandingScroll({ children }: Props) {
  const target = useMotionValue(0);
  const smooth = useSpring(target, { stiffness: 90, damping: 38, mass: 0.85 });
  const htmlClass = 'landing-scrollbar-hidden';
  const wheelScalar = 0.58;

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;

    const root = document.documentElement;
    root.classList.add(htmlClass);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const useSmoothScroll = !reduced && window.matchMedia('(pointer: fine)').matches;

    const maxScrollY = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const clamp = (y: number) => Math.min(maxScrollY(), Math.max(0, y));

    const y0 = window.scrollY;
    target.set(y0);
    smooth.jump(y0, true);

    /**
     * Where a section should sit: below the sticky header (its `scroll-margin-top`, else 72px).
     * Uses layout offsets, not getBoundingClientRect, so any transform on the way is ignored.
     */
    const sectionY = (el: HTMLElement) => {
      let top = 0;
      for (let node: HTMLElement | null = el; node; node = node.offsetParent as HTMLElement | null) {
        top += node.offsetTop;
      }
      const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 72;
      return clamp(top - margin);
    };

    const glideTo = (y: number) => {
      if (useSmoothScroll) target.set(y);
      else window.scrollTo({ top: y, behavior: reduced ? 'auto' : 'smooth' });
    };

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!(a instanceof HTMLAnchorElement)) return;
      const hit = sameDocumentTarget(a);
      if (!hit) return;
      // Handle it here, before Next's <Link> (which skips prevented clicks) or the browser jumps.
      e.preventDefault();
      if (window.location.hash !== hit.hash) {
        window.history.pushState(null, '', hit.hash);
      }
      glideTo(sectionY(hit.el));
    };
    // Capture phase: runs before React's handlers on the root.
    document.addEventListener('click', onClick, true);

    if (!useSmoothScroll) {
      return () => {
        root.classList.remove(htmlClass);
        document.removeEventListener('click', onClick, true);
      };
    }

    let lastApplied = y0;
    const applyScroll = (y: number) => {
      const next = clamp(y);
      lastApplied = next;
      window.scrollTo(0, next);
    };
    const unsubSmooth = smooth.on('change', applyScroll);

    const onScroll = () => {
      const y = window.scrollY;
      // Our own scrollTo (within rounding): nothing to do.
      if (Math.abs(y - lastApplied) <= 2) return;
      // Someone else scrolled: follow them instead of animating back.
      lastApplied = y;
      target.set(y);
      smooth.jump(y);
    };
    window.addEventListener('scroll', onScroll, { passive: true });

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.25) return;
      e.preventDefault();
      target.set(clamp(target.get() + e.deltaY * wheelScalar));
    };
    window.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      root.classList.remove(htmlClass);
      document.removeEventListener('click', onClick, true);
      unsubSmooth();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', onWheel);
    };
  }, [smooth, target]);

  return <>{children}</>;
}
