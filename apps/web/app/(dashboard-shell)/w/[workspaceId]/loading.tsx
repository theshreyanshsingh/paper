'use client';

import { SmoothSpinner } from '@/components/smooth-spinner';

export default function WorkspaceLoading() {
  return (
    <div
      className="flex w-full min-h-[min(70dvh,640px)] items-center justify-center bg-white"
      role="status"
      aria-live="polite"
    >
      <span className="sr-only">Loading</span>
      <SmoothSpinner size={24} />
    </div>
  );
}
