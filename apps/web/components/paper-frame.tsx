import Link from 'next/link';
import type { ReactNode } from 'react';
import { DoodleIcon } from '@/components/marketing/doodles';
import { mktGroteskVars, mktPaperBg } from '@/lib/marketing';

/**
 * Page frame for the screens outside the dashboard (sign-in, onboarding, invites, extension
 * connect, email links): the marketing site's paper background, Space Grotesk, the doodle logo
 * linking home, and the content centred below. No shadows, no color.
 */
export function PaperFrame({ children }: { children: ReactNode }) {
  return (
    <div
      className={`relative flex min-h-dvh flex-col ${mktPaperBg} font-sans text-sm text-neutral-900 antialiased`}
      style={mktGroteskVars}
    >
      {/* Faint notebook dot grid, as behind the landing hero, fading out downwards */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[28rem] bg-[radial-gradient(rgb(23_23_23/0.10)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:linear-gradient(to_bottom,black_30%,transparent)]"
      />
      <header className="relative flex h-16 items-center px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-2 font-sans text-lg font-bold tracking-tight text-neutral-900"
        >
          <DoodleIcon name="transcript" className="h-7 w-7" />
          Paper
        </Link>
      </header>
      <main className="relative flex flex-1 items-start justify-center px-4 pb-16 pt-6 sm:items-center sm:px-6 sm:pt-0">
        {children}
      </main>
    </div>
  );
}

/** The white sheet these pages put their content on: thin graphite edge, no shadow. */
export const paperSheet = 'w-full overflow-hidden rounded-2xl border border-neutral-200 bg-white';
