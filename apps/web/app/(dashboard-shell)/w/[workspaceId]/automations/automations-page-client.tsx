'use client';

import { mktSerifTitle } from '@/lib/marketing';
import { motion, type Variants } from 'framer-motion';

const rise: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0.25, 0.1, 0.25, 1] as [number, number, number, number] } },
};

export function AutomationsPageClient() {
  return (
    <div className="mx-auto w-full max-w-2xl flex-1 px-4 pb-10 pt-4 sm:px-6 lg:px-8">
      <motion.p
        variants={rise}
        initial="hidden"
        animate="visible"
        className="text-sm text-neutral-600"
      >
        Automate follow-ups, routing, and notifications around your meetings. This area is
        under construction; you will be able to define rules here in a future release.
      </motion.p>
      <motion.div
        variants={rise}
        initial="hidden"
        animate="visible"
        transition={{ delay: 0.06 }}
        className="mt-8 flex min-h-[12rem] items-center justify-center rounded-2xl border border-dashed border-neutral-200 bg-neutral-50/50 px-4 py-8 text-center"
      >
        <p className={`${mktSerifTitle} text-sm text-neutral-500`}>
          No automations available yet
        </p>
      </motion.div>
    </div>
  );
}
