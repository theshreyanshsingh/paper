import { auth } from '@/auth';
import { listWorkspaceRecordings, type RecordingListItem } from '@/lib/recordings';
import Link from 'next/link';
import { redirect } from 'next/navigation';

type Props = { params: Promise<{ workspaceId: string }> };

function titleForRecording(recording: RecordingListItem): string {
  return recording.title?.trim() || recording.sourceTabTitle?.trim() || 'Untitled meeting';
}

function formatDate(ts: number): string {
  return new Intl.DateTimeFormat('en', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(ts * 1000));
}

function formatTime(ts: number | null): string {
  if (!ts) return 'Time unavailable';
  return new Intl.DateTimeFormat('en', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ts * 1000));
}

function formatDuration(startedAt: number | null, endedAt: number | null): string {
  if (!startedAt || !endedAt || endedAt <= startedAt) return 'In progress';
  const minutes = Math.max(1, Math.round((endedAt - startedAt) / 60));
  return `${minutes} min`;
}

function groupByDay(recordings: RecordingListItem[]): Array<[string, RecordingListItem[]]> {
  const groups = new Map<string, RecordingListItem[]>();
  for (const recording of recordings) {
    const day = formatDate(recording.startedAt ?? recording.createdAt);
    groups.set(day, [...(groups.get(day) ?? []), recording]);
  }
  return Array.from(groups.entries());
}

export default async function WorkspaceHome({ params }: Props) {
  const { workspaceId } = await params;
  const session = await auth();
  const email = session?.user?.email;
  if (!session?.user?.id || !email) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/w/${workspaceId}`)}`);
  }

  const recordings = await listWorkspaceRecordings({
    webUserId: session.user.id,
    workspaceId,
    limit: 50,
  }).catch((error) => {
    console.error('[meetings] recording list failed', error);
    return [] as RecordingListItem[];
  });

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-6xl flex-col px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Meetings</h1>
          <p className="mt-1 text-xs text-neutral-500">
            {recordings.length === 1 ? '1 recorded meeting' : `${recordings.length} recorded meetings`}
          </p>
        </div>
        <button
          type="button"
          className="inline-flex items-center justify-center rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-700 transition hover:bg-neutral-50"
        >
          Filters
        </button>
      </div>

      <div className="paper-scrollbar-hidden min-h-0 flex-1 overflow-y-auto">
        {recordings.length === 0 ? (
          <div className="mt-10 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-600">
            No meetings have been recorded yet. Once the extension finishes a capture, it will appear here.
          </div>
        ) : (
          <div className="space-y-9 pb-8 pt-8">
            {groupByDay(recordings).map(([day, items]) => (
              <section key={day}>
                <div className="mb-3 flex items-center gap-3 px-1 text-xs text-neutral-500">
                  <span className="h-4 w-4 rounded-md border border-neutral-200 bg-white" aria-hidden />
                  <h2>{day}</h2>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {items.map((recording) => {
                    const meta = `${formatDate(recording.startedAt ?? recording.createdAt)} · ${formatTime(recording.startedAt)} · ${formatDuration(recording.startedAt, recording.endedAt)}`;
                    return (
                      <Link
                        key={recording.id}
                        href={`/w/${encodeURIComponent(workspaceId)}/recordings/${encodeURIComponent(recording.id)}`}
                        className="group flex aspect-square w-full flex-col justify-between rounded-md border border-neutral-200 bg-white px-2 py-1 text-left transition hover:border-neutral-300"
                      >
                        <div className="flex justify-end">
                          <span className="rounded-md bg-neutral-50 px-2 py-1 text-xs font-medium capitalize text-neutral-500">
                            {recording.status}
                          </span>
                        </div>
                        <span className="min-w-0">
                          <span className="flex items-center gap-2 text-base font-semibold text-neutral-900">
                            <span className="line-clamp-2">{titleForRecording(recording)}</span>
                            <span className="shrink-0 text-neutral-400 transition group-hover:translate-x-0.5">›</span>
                          </span>
                          <span className="mt-2 block truncate text-xs text-neutral-500" title={meta}>
                            {meta}
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
