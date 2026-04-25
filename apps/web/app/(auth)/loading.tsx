import { PaperStatusCard } from '@/components/paper-status-card';

export default function AuthLoading() {
  return (
    <PaperStatusCard
      title="Welcome back!"
      message="Checking your Paper account."
      loading
    />
  );
}
