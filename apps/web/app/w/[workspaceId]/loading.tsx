import { PaperStatusCard } from '@/components/paper-status-card';

export default function WorkspaceLoading() {
  return (
    <PaperStatusCard
      title="Loading workspace"
      message="We are preparing your Paper workspace."
      loading
    />
  );
}
