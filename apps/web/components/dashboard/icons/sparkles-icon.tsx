"use client";

import { cn } from "@/lib/utils";
import type { HTMLMotionProps, Variants } from "motion/react";
import { motion, useAnimation, useReducedMotion } from "motion/react";
import { forwardRef, useCallback, useImperativeHandle, useRef } from "react";

export interface SparklesIconHandle {
 startAnimation: () => void;
 stopAnimation: () => void;
}

interface SparklesIconProps extends HTMLMotionProps<"div"> {
 size?: number;
 duration?: number;
 isAnimated?: boolean;
}

const SparklesIcon = forwardRef<SparklesIconHandle, SparklesIconProps>(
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
     reduced ? controls.start("normal") : controls.start("animate"),
    stopAnimation: () => controls.start("normal"),
   };
  });

  const handleEnter = useCallback(
   (e?: React.MouseEvent<HTMLDivElement>) => {
    if (!isAnimated || reduced) return;
    if (!isControlled.current) controls.start("animate");
    else onMouseEnter?.(e as any);
   },
   [controls, reduced, isAnimated, onMouseEnter],
  );

  const handleLeave = useCallback(
   (e?: React.MouseEvent<HTMLDivElement>) => {
    if (!isControlled.current) controls.start("normal");
    else onMouseLeave?.(e as any);
   },
   [controls, onMouseLeave],
  );

  const iconVariants: Variants = {
   normal: { scale: 1, rotate: 0 },
   animate: {
    scale: [1, 1.06, 0.98, 1],
    rotate: [0, -2, 1, 0],
    transition: {
     duration: 0.85 * duration,
     ease: [0.22, 1, 0.36, 1],
    },
   },
  };

  const starVariants: Variants = {
   normal: { opacity: 1, scale: 1 },
   animate: {
    opacity: [0.6, 1, 1],
    scale: [0.7, 1.15, 1],
    transition: {
     duration: 0.7 * duration,
     ease: "easeOut",
     delay: 0.05,
    },
   },
  };

  const crossVariants: Variants = {
   normal: { opacity: 0.9, scale: 1, rotate: 0 },
   animate: {
    opacity: [0, 1],
    scale: [0.4, 1],
    rotate: [-45, 0],
    transition: {
     duration: 0.55 * duration,
     ease: "easeOut",
     delay: 0.16,
    },
   },
  };

  const dotVariants: Variants = {
   normal: { opacity: 1, scale: 1, y: 0 },
   animate: {
    opacity: [0, 1],
    scale: [0.4, 1],
    y: [4, 0],
    transition: {
     duration: 0.5 * duration,
     ease: "easeOut",
     delay: 0.28,
    },
   },
  };

  return (
   <motion.div
    className={cn("inline-flex items-center justify-center", className)}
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
     variants={iconVariants}
    >
     <motion.path
      d="M12 3 13.8 7.7 18.5 9.5 13.8 11.3 12 16 10.2 11.3 5.5 9.5 10.2 7.7 12 3Z"
      variants={starVariants}
      initial="normal"
      animate={controls}
     />
     <motion.path
      d="M20 2v4"
      variants={crossVariants}
      initial="normal"
      animate={controls}
     />
     <motion.path
      d="M22 4h-4"
      variants={crossVariants}
      initial="normal"
      animate={controls}
     />
     <motion.circle
      cx="4"
      cy="20"
      r="2"
      variants={dotVariants}
      initial="normal"
      animate={controls}
     />
    </motion.svg>
   </motion.div>
  );
 },
);

SparklesIcon.displayName = "SparklesIcon";
export { SparklesIcon };
