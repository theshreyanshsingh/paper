import { formatMomentTime, segmentForMoment, type RecordingMoment } from '@/lib/recording-moments';

type Segment = { id: string; startMs: number; endMs: number; text: string };

/** "Marked moments": what the recorder flagged during the meeting, with the words said then. */
export function RecordingMomentsList({
  moments,
  segments,
}: {
  moments: RecordingMoment[] | undefined;
  segments: Segment[];
}) {
  if (!moments || moments.length === 0) return null;
  return (
    <div className="mb-4 rounded-md border border-amber-200 bg-amber-50/60 px-3 py-2.5">
      <p className="m-0 text-xs font-semibold text-neutral-900">
        Marked moments <span className="font-normal text-neutral-500">({moments.length})</span>
      </p>
      <ul className="m-0 mt-1.5 list-none space-y-1.5 p-0">
        {moments.map((m) => {
          const seg = segmentForMoment(m.offsetMs, segments);
          const text = m.label?.trim() || seg?.text.replace(/\n+/g, ' ').trim() || null;
          return (
            <li key={m.id} className="text-xs leading-relaxed text-neutral-800">
              <span className="mr-2 inline-block min-w-[3.5rem] font-mono text-[11px] tabular-nums text-amber-800">
                {formatMomentTime(m.offsetMs)}
              </span>
              {text ?? <span className="italic text-neutral-500">Nothing was said right then.</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
