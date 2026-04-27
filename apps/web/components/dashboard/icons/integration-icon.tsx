'use client';

import { cn } from '@/lib/utils';
import type { HTMLMotionProps, Variants } from 'motion/react';
import { motion, useAnimation, useReducedMotion } from 'motion/react';
import { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';

export interface IntegrationIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

interface IntegrationIconProps extends HTMLMotionProps<'div'> {
  size?: number;
  duration?: number;
  isAnimated?: boolean;
}

const IntegrationIcon = forwardRef<IntegrationIconHandle, IntegrationIconProps>(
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

    const bodyVariants: Variants = {
      normal: { x: 0, y: 0, rotate: 0 },
      animate: {
        x: [0, 1.2, -0.5, 0],
        y: [0, -0.8, 0.4, 0],
        rotate: [0, -4, 2, 0],
        transition: {
          duration: 0.65 * duration,
          ease: [0.22, 1, 0.36, 1],
        },
      },
    };

    const prongVariants: Variants = {
      normal: { pathLength: 1, opacity: 1 },
      animate: {
        pathLength: [0.55, 1, 1],
        opacity: [0.75, 1, 1],
        transition: {
          duration: 0.5 * duration,
          ease: 'easeInOut',
        },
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
          <motion.g variants={bodyVariants}>
            <path d="M12 22v-5" />
            <path d="M9 8V2" />
            <path d="M15 8V2" />
            <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8h12Z" />
          </motion.g>
          <motion.path
            d="M7 12h2M15 12h2"
            variants={prongVariants}
          />
        </motion.svg>
      </motion.div>
    );
  },
);

IntegrationIcon.displayName = 'IntegrationIcon';
export { IntegrationIcon };
