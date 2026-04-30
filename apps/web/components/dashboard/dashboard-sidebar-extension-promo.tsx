'use client';

import { IconChrome } from '@/components/marketing/icon-chrome';
import { chromeExtensionUrl } from '@/lib/marketing';
import { memo } from 'react';

/** Sidebar marketing only: no account or app preferences (those live under Settings). */
export const DashboardSidebarExtensionPromo = memo(function DashboardSidebarExtensionPromo() {
  return (
    <div className="mb-3 rounded-lg border border-neutral-200/90 bg-neutral-100 px-2 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-600">Paper extension</p>
      <p className="mt-1 text-[11px] leading-snug text-neutral-600">
        Capture Meet, Teams, and Zoom in the browser with our Chrome extension.
      </p>
      <a
        href={chromeExtensionUrl}
        target="_blank"
        rel="noreferrer"
        className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-[11px] font-medium text-neutral-900 transition hover:bg-neutral-50"
      >
        <IconChrome className="h-3.5 w-3.5 shrink-0" />
        Get Chrome extension
      </a>
    </div>
  );
});
