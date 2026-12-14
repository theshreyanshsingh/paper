import type { ReactNode } from 'react';
import { PaperFrame } from '@/components/paper-frame';

export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return <PaperFrame>{children}</PaperFrame>;
}
