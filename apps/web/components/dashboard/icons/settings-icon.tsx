"use client";

import { cn } from "@/lib/utils";
import type { HTMLMotionProps, Variants } from "motion/react";
import { motion, useAnimation, useReducedMotion } from "motion/react";
import { forwardRef, useCallback, useImperativeHandle, useRef } from "react";

export interface SettingsIconHandle {
 startAnimation: () => void;
 stopAnimation: () => void;
}

interface SettingsIconProps extends HTMLMotionProps<"div"> {
 size?: number;
 duration?: number;
 isAnimated?: boolean;
}

const SettingsIcon = forwardRef<SettingsIconHandle, SettingsIconProps>(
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

  const groupSpin: Variants = {
   normal: { rotate: 0, scale: 1, y: 0 },
   animate: {
    rotate: [0, 16, 0],
    scale: [1, 1.06, 1],
    y: [0, -0.8, 0],
    transition: { duration: 0.9 * duration, ease: "easeInOut" },
   },
  };

  const gearDraw: Variants = {
   normal: { pathLength: 0, opacity: 1 },
   animate: {
    pathLength: 1,
    opacity: 1,
    transition: {
     duration: 0.7 * duration,
     ease: "easeInOut",
     delay: 0.06,
    },
   },
  };

  const coreDraw: Variants = {
   normal: { pathLength: 0, scale: 1, opacity: 1 },
   animate: {
    pathLength: 1,
    scale: [1, 1.08, 1],
    opacity: [1, 1, 1],
    transition: {
     duration: 0.6 * duration,
     ease: "easeInOut",
     delay: 0.26,
    },
   },
  };

  const tickSpark = (delay: number): Variants => ({
   normal: { opacity: 0, scale: 0.6 },
   animate: {
    opacity: [0, 1, 0],
    scale: [0.6, 1.25, 1],
    transition: { duration: 0.35 * duration, ease: "easeOut", delay },
   },
  });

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
     className="lucide lucide-settings-icon lucide-settings"
    >
     <motion.g variants={groupSpin} initial="normal" animate={controls}>
      <motion.path
       d="M11 3h2l.6 2.2a7.5 7.5 0 0 1 2 .8l2-1.1 1.4 1.4-1.1 2a7.5 7.5 0 0 1 .8 2L21 11v2l-2.2.6a7.5 7.5 0 0 1-.8 2l1.1 2-1.4 1.4-2-1.1a7.5 7.5 0 0 1-2 .8L13 21h-2l-.6-2.2a7.5 7.5 0 0 1-2-.8l-2 1.1-1.4-1.4 1.1-2a7.5 7.5 0 0 1-.8-2L3 13v-2l2.2-.6a7.5 7.5 0 0 1 .8-2l-1.1-2 1.4-1.4 2 1.1a7.5 7.5 0 0 1 2-.8L11 3Z"
       pathLength={1}
       variants={gearDraw}
       initial="normal"
       animate={controls}
      />
      <motion.circle
       cx="12"
       cy="12"
       r="3"
       variants={coreDraw}
       initial="normal"
       animate={controls}
      />

      <motion.circle
       cx="12"
       cy="4"
       r="0.75"
       fill="currentColor"
       variants={tickSpark(0.18)}
       initial="normal"
       animate={controls}
      />
      <motion.circle
       cx="19"
       cy="8"
       r="0.65"
       fill="currentColor"
       variants={tickSpark(0.26)}
       initial="normal"
       animate={controls}
      />
      <motion.circle
       cx="19"
       cy="16"
       r="0.65"
       fill="currentColor"
       variants={tickSpark(0.34)}
       initial="normal"
       animate={controls}
      />
      <motion.circle
       cx="12"
       cy="20"
       r="0.65"
       fill="currentColor"
       variants={tickSpark(0.42)}
       initial="normal"
       animate={controls}
      />
      <motion.circle
       cx="5"
       cy="16"
       r="0.65"
       fill="currentColor"
       variants={tickSpark(0.5)}
       initial="normal"
       animate={controls}
      />
      <motion.circle
       cx="5"
       cy="8"
       r="0.65"
       fill="currentColor"
       variants={tickSpark(0.58)}
       initial="normal"
       animate={controls}
      />
     </motion.g>
    </motion.svg>
   </motion.div>
  );
 },
);

SettingsIcon.displayName = "SettingsIcon";
export { SettingsIcon };
