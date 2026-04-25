'use client';

import { useEffect, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { PaperStatusCard } from '@/components/paper-status-card';

type Props = {
  callbackUrl: string;
};

export function LoginRedirect({ callbackUrl }: Props) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  useEffect(() => {
    startTransition(() => {
      router.replace(callbackUrl);
    });
  }, [callbackUrl, router, startTransition]);

  const message = callbackUrl.startsWith('/extension/connect')
    ? 'Finishing sign-in and taking you back to the Paper extension.'
    : 'Taking you straight to your dashboard.';

  return <PaperStatusCard title="Welcome back!" message={message} loading />;
}
