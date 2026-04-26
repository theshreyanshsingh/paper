"use client";

import { cn } from "@/lib/utils";
import type { HTMLMotionProps, Variants } from "motion/react";
import { motion, useAnimation, useReducedMotion } from "motion/react";
import { forwardRef, useCallback, useImperativeHandle, useRef } from "react";

export interface FolderOpenIconHandle {
 startAnimation: () => void;
 stopAnimation: () => void;
}

interface FolderOpenIconProps extends HTMLMotionProps<"div"> {
 size?: number;
 duration?: number;
 isAnimated?: boolean;
}

const FolderOpenIcon = forwardRef<FolderOpenIconHandle, FolderOpenIconProps>(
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
  const folderControls = useAnimation();
  const paperControls = useAnimation();
  const reduced = useReducedMotion();
  const isControlled = useRef(false);

  useImperativeHandle(ref, () => {
   isControlled.current = true;
   return {
    startAnimation: () => {
     if (reduced) {
      folderControls.start("normal");
      paperControls.start("normal");
     } else {
      folderControls.start("animate");
      paperControls.start("animate");
     }
    },
    stopAnimation: () => {
     folderControls.start("normal");
     paperControls.start("normal");
    },
   };
  });

  const handleEnter = useCallback(
   (e?: React.MouseEvent<HTMLDivElement>) => {
    if (!isAnimated || reduced) return;
    if (!isControlled.current) {
     folderControls.start("animate");
     paperControls.start("animate");
    } else {
     onMouseEnter?.(e as any);
    }
   },
   [folderControls, paperControls, reduced, onMouseEnter, isAnimated],
  );

  const handleLeave = useCallback(
   (e?: React.MouseEvent<HTMLDivElement>) => {
    if (!isControlled.current) {
     folderControls.start("normal");
     paperControls.start("normal");
    } else {
     onMouseLeave?.(e as any);
    }
   },
   [folderControls, paperControls, onMouseLeave],
  );

  const folderVariants: Variants = {
   normal: { scale: 1, rotate: 0, y: 0 },
   animate: {
    scale: [1, 1.05, 0.97, 1],
    rotate: [0, -2, 2, 0],
    y: [0, -1.5, 0.5, 0],
    transition: { duration: 0.9 * duration, ease: "easeInOut" },
   },
  };

  const paperVariants: Variants = {
   normal: { y: 0, opacity: 0 },
   animate: {
    y: [-6, 0],
    opacity: [0, 1, 0],
    transition: { duration: 1 * duration, ease: "easeInOut", delay: 0.2 },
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
    >
     <path d="M3 9.5V7.5A1.5 1.5 0 0 1 4.5 6H10l2 2h7.5A1.5 1.5 0 0 1 21 9.5V11" />
     <motion.path
      d="M3.4 18.4 5.35 12.1A2 2 0 0 1 7.26 10.7H20.4a1.6 1.6 0 0 1 1.54 2.02l-1.38 5.18A1.6 1.6 0 0 1 19 19.1H4.92a1.6 1.6 0 0 1-1.52-.7Z"
      animate={folderControls}
      initial="normal"
      variants={folderVariants}
     />
     <motion.rect
      x="7"
      y="11"
      width="10"
      height="6"
      rx="1"
      animate={paperControls}
      initial="normal"
      variants={paperVariants}
     />
    </motion.svg>
   </motion.div>
  );
 },
);

FolderOpenIcon.displayName = "FolderOpenIcon";
export { FolderOpenIcon };
