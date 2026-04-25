'use client';

import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { mktSerifTitle } from '@/lib/marketing';
import { SmoothSpinner } from '@/components/smooth-spinner';

type Props = {
  title: string;
  message: string;
  loading?: boolean;
  children?: ReactNode;
};

export function PaperStatusCard({ title, message, loading = false, children }: Props) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-white p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.25, 0.1, 0.25, 1] }}
        className="w-full max-w-[400px] overflow-hidden rounded-md border border-neutral-200 bg-white shadow-sm"
      >
        <div className="px-8 pb-8 pt-10 text-center sm:px-9">
          <p className={`${mktSerifTitle} mb-4 text-2xl`}>Paper</p>
          <h1 className="[font-family:var(--font-sans)] text-3xl font-bold leading-tight text-neutral-900">
            {title}
          </h1>
          <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{message}</p>
          {loading ? (
            <div className="mt-6 flex justify-center">
              <SmoothSpinner size={22} />
            </div>
          ) : null}
          {children ? <div className="mt-6">{children}</div> : null}
        </div>
      </motion.div>
    </div>
  );
}
