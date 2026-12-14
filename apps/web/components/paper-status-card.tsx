'use client';

import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { PaperFrame, paperSheet } from '@/components/paper-frame';
import { SmoothSpinner } from '@/components/smooth-spinner';

type Props = {
  title: string;
  message: string;
  loading?: boolean;
  children?: ReactNode;
};

/** A full page with one short message on a paper sheet (loading, redirects, email links, errors). */
export function PaperStatusCard({ title, message, loading = false, children }: Props) {
  return (
    <PaperFrame>
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.25, 0.1, 0.25, 1] }}
        className={`${paperSheet} max-w-[400px]`}
      >
        <div className="px-8 pb-8 pt-9 text-center sm:px-9">
          <h1 className="font-sans text-2xl font-semibold leading-tight tracking-tight text-neutral-900">{title}</h1>
          <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{message}</p>
          {loading ? (
            <div className="mt-6 flex justify-center">
              <SmoothSpinner size={22} />
            </div>
          ) : null}
          {children ? <div className="mt-6">{children}</div> : null}
        </div>
      </motion.div>
    </PaperFrame>
  );
}
