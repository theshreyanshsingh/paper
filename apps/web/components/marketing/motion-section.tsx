'use client';

import { motion, type HTMLMotionProps } from 'framer-motion';
import type { ReactNode } from 'react';

type Props = { children: ReactNode; className?: string } & Pick<
  HTMLMotionProps<'section'>,
  'id' | 'aria-label'
>;

/**
 * Subtle in-view entrance for marketing sections. Safe to wrap from Server Components
 * by re-exporting this client boundary.
 */
export function MotionSection({ children, className, ...rest }: Props) {
  return (
    <motion.section
      className={className}
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12, margin: '0px 0px -12% 0px' }}
      transition={{ duration: 0.45, ease: [0.25, 0.1, 0.25, 1] }}
      {...rest}
    >
      {children}
    </motion.section>
  );
}
