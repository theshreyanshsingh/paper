'use client';

import { cn } from '@/lib/utils';
import type { HTMLMotionProps, Variants } from 'motion/react';
import { motion, useAnimation, useReducedMotion } from 'motion/react';
import { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';

export interface AutomationIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

interface AutomationIconProps extends HTMLMotionProps<'div'> {
  size?: number;
  duration?: number;
  isAnimated?: boolean;
}

const AutomationIcon = forwardRef<AutomationIconHandle, AutomationIconProps>(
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
    const isControlled = useRef(false);

    useImperativeHandle(ref, () => {
      isControlled.current = true;
      return {
        startAnimation: () =>
          reduced ? controls.start('normal') : controls.start('animate'),
        stopAnimation: () => controls.start('normal'),
      };
    });

    const handleEnter = useCallback(
      (e?: React.MouseEvent<HTMLDivElement>) => {
        if (!isAnimated || reduced) return;
        if (!isControlled.current) controls.start('animate');
        else onMouseEnter?.(e as never);
      },
      [controls, reduced, isAnimated, onMouseEnter],
    );

    const handleLeave = useCallback(
      (e?: React.MouseEvent<HTMLDivElement>) => {
        if (!isControlled.current) controls.start('normal');
        else onMouseLeave?.(e as never);
      },
      [controls, onMouseLeave],
    );

    const lineVariants: Variants = {
      normal: { pathLength: 1, opacity: 1 },
      animate: {
        pathLength: [0.45, 1, 0.7, 1],
        opacity: [0.55, 1, 0.9, 1],
        transition: {
          duration: 0.75 * duration,
          ease: [0.4, 0, 0.2, 1],
        },
      },
    };

    const nodeVariants: Variants = {
      normal: { scale: 1 },
      animate: {
        scale: [1, 1.15, 1],
        transition: { duration: 0.55 * duration, ease: 'easeOut' },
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
          <motion.path
            d="M6 4v3a1 1 0 0 0 1 1h2a1 1 0 0 1 1 1v2a1 1 0 0 0 1 1h2M18 4v3a1 1 0 0 1-1 1h-2a1 1 0 0 0-1 1v2a1 1 0 0 1-1 1H8"
            variants={lineVariants}
          />
          <motion.circle cx="6" cy="4" r="1.5" variants={nodeVariants} />
          <motion.circle cx="18" cy="4" r="1.5" variants={nodeVariants} />
          <motion.circle cx="6" cy="20" r="1.5" variants={nodeVariants} />
        </motion.svg>
      </motion.div>
    );
  },
);

AutomationIcon.displayName = 'AutomationIcon';
export { AutomationIcon };
