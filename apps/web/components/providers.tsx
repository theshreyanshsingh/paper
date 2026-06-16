'use client';

import { SessionProvider } from 'next-auth/react';
import { PostHogProvider } from '@/components/posthog-provider';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <PostHogProvider>
      <SessionProvider refetchInterval={0} refetchOnWindowFocus={false}>
        {children}
      </SessionProvider>
    </PostHogProvider>
  );
}
