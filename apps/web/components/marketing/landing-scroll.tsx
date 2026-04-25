'use client';

import { useMotionValue, useSpring } from 'framer-motion';
import { useLayoutEffect, useRef } from 'react';

type Props = { children: React.ReactNode };

export function LandingScroll({ children }: Props) {
  const target = useMotionValue(0);
  const smooth = useSpring(target, { stiffness: 90, damping: 38, mass: 0.85 });
  const programmatic = useRef(false);
  const htmlClass = 'landing-scrollbar-hidden';
  const wheelScalar = 0.58;

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;

    const root = document.documentElement;
    root.classList.add(htmlClass);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const useSmoothScroll = !reduced && window.matchMedia('(pointer: fine)').matches;

    const maxScrollY = () =>
      Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

    const y0 = window.scrollY;
    target.set(y0);
    smooth.jump(y0, true);

    if (!useSmoothScroll) {
      return () => {
        root.classList.remove(htmlClass);
      };
    }

    const applyScroll = (y: number) => {
      programmatic.current = true;
      window.scrollTo(0, y);
      requestAnimationFrame(() => {
        programmatic.current = false;
      });
    };

    const unsubSmooth = smooth.on('change', applyScroll);

    const onScroll = () => {
      if (programmatic.current) return;
      target.set(window.scrollY);
    };
    window.addEventListener('scroll', onScroll, { passive: true });

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.25) return;
      e.preventDefault();
      const max = maxScrollY();
      const next = Math.min(max, Math.max(0, target.get() + e.deltaY * wheelScalar));
      target.set(next);
    };
    window.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      root.classList.remove(htmlClass);
      unsubSmooth();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', onWheel);
    };
  }, [smooth, target]);

  return <>{children}</>;
}
