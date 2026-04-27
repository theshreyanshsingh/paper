import { auth } from '@/auth';
import { isOnboardingComplete } from '@/lib/web-user-onboarding';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

export default async function OnboardingAuthLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  if (!session?.user?.id) {
    redirect('/login?callbackUrl=%2Fonboarding');
  }
  if (await isOnboardingComplete(session.user.id)) {
    redirect('/dashboard');
  }
  return children;
}
