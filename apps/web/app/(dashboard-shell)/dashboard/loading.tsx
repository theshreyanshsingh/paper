import { SmoothSpinner } from '@/components/smooth-spinner';

export default function DashboardLoading() {
  return (
    <div
      className="flex min-h-[min(70dvh,640px)] w-full items-center justify-center bg-white"
      role="status"
      aria-live="polite"
    >
      <span className="sr-only">Loading dashboard</span>
      <SmoothSpinner size={24} />
    </div>
  );
}
