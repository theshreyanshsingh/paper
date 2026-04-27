'use client';

import { cn } from '@/lib/utils';
import type { HTMLMotionProps, Variants } from 'motion/react';
import { motion, useAnimation, useReducedMotion } from 'motion/react';
import { forwardRef, useCallback, useImperativeHandle } from 'react';

export interface CopyIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

interface CopyIconProps extends HTMLMotionProps<'div'> {
  size?: number;
  duration?: number;
  isAnimated?: boolean;
}

const CopyIcon = forwardRef<CopyIconHandle, CopyIconProps>(
  (
    {
      onMouseEnter,
      onMouseLeave,
      className,
      size = 24,
      duration = 1,
      isAnimated = true,
      ...props
    },
    ref,
  ) => {
    const controls = useAnimation();
    const reduced = useReducedMotion();

    useImperativeHandle(ref, () => ({
      startAnimation: () => (reduced ? controls.start('normal') : controls.start('animate')),
      stopAnimation: () => controls.start('normal'),
    }));

    const handleEnter = useCallback(
      (e?: React.MouseEvent<HTMLDivElement>) => {
        if (!isAnimated || reduced) return;
        void controls.start('animate');
        onMouseEnter?.(e as React.MouseEvent<HTMLDivElement>);
      },
      [controls, reduced, isAnimated, onMouseEnter],
    );

    const handleLeave = useCallback(
      (e?: React.MouseEvent<HTMLDivElement>) => {
        void controls.start('normal');
        onMouseLeave?.(e as React.MouseEvent<HTMLDivElement>);
      },
      [controls, onMouseLeave],
    );

    const backVariants: Variants = {
      normal: { x: 0, y: 0, opacity: 1 },
      animate: {
        x: [0, -1.5, 0.5, 0],
        y: [0, -1.5, 0.5, 0],
        opacity: [1, 0.85, 1],
        transition: { duration: 0.65 * duration, ease: 'easeInOut' },
      },
    };

    const frontVariants: Variants = {
      normal: { x: 0, y: 0 },
      animate: {
        x: [0, 1.5, -0.5, 0],
        y: [0, 1.5, -0.5, 0],
        transition: { duration: 0.65 * duration, ease: 'easeInOut' },
      },
    };

    return (
      <motion.div
        className={cn('inline-flex items-center justify-center', className)}
        onMouseEnter={handleEnter}
        onMouseLeave={handleLeave}
        {...props}
      >
        <motion.svg
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          animate={controls}
          initial="normal"
        >
          <motion.g variants={backVariants} initial="normal" animate={controls}>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"
            />
          </motion.g>
          <motion.g variants={frontVariants} initial="normal" animate={controls}>
            <rect x="9" y="9" width="13" height="13" rx="2" fill="none" />
          </motion.g>
        </motion.svg>
      </motion.div>
    );
  },
);

CopyIcon.displayName = 'CopyIcon';
export { CopyIcon };
