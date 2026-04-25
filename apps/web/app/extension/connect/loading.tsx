import { PaperStatusCard } from '@/components/paper-status-card';

export default function ExtensionConnectLoading() {
  return (
    <PaperStatusCard
      title="Welcome back!"
      message="Finishing sign-in for the Paper extension."
      loading
    />
  );
}
