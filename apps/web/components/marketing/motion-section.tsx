'use client';

import { motion } from 'framer-motion';
import type { ReactNode } from 'react';

type Props = { children: ReactNode; className?: string; id?: string; 'aria-label'?: string };

/**
 * Subtle in-view entrance for marketing sections. Safe to wrap from Server Components
 * by re-exporting this client boundary.
 *
 * The entrance transform is on an inner wrapper, never on the `<section>` itself: `#id` anchor
 * jumps measure the section, and a still-translated section would land them 20px off.
 */
export function MotionSection({ children, className, id, 'aria-label': ariaLabel }: Props) {
  return (
    <section id={id} aria-label={ariaLabel}>
      <motion.div
        className={className}
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.12, margin: '0px 0px -12% 0px' }}
        transition={{ duration: 0.45, ease: [0.25, 0.1, 0.25, 1] }}
      >
        {children}
      </motion.div>
    </section>
  );
}
