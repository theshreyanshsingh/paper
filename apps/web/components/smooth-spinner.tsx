'use client';

import { motion } from 'framer-motion';

type Props = {
  className?: string;
  size?: number;
};

export function SmoothSpinner({ className = '', size = 20 }: Props) {
  return (
    <span
      className={`relative inline-flex shrink-0 ${className}`.trim()}
      style={{ width: size, height: size }}
      aria-hidden
    >
      <motion.span
        className="absolute inset-0 rounded-full border-2 border-neutral-300 border-r-neutral-900"
        animate={{ rotate: 360 }}
        transition={{ duration: 1.05, ease: 'linear', repeat: Infinity }}
      />
      <motion.span
        className="absolute inset-[28%] rounded-full bg-neutral-900"
        animate={{ scale: [0.9, 1.08, 0.9], opacity: [0.72, 1, 0.72] }}
        transition={{ duration: 1.35, ease: [0.25, 0.1, 0.25, 1], repeat: Infinity }}
      />
    </span>
  );
}
