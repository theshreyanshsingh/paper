import { PaperStatusCard } from '@/components/paper-status-card';

export default function DashboardLoading() {
  return (
    <PaperStatusCard
      title="Welcome back!"
      message="Loading your dashboard."
      loading
    />
  );
}
