import type { ReactNode } from 'react';
import { PaperStatusCard } from '@/components/paper-status-card';

type Props = {
  title: string;
  message: string;
  loading?: boolean;
  children?: ReactNode;
};

export function ExtensionConnectShell({ title, message, loading = false, children }: Props) {
  return (
    <PaperStatusCard title={title} message={message} loading={loading}>
      {children}
    </PaperStatusCard>
  );
}
