import { MotionSection } from '@/components/marketing/motion-section';
import { mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

const features = [
  { t: 'Meet, Teams & Zoom (in Chrome)', d: 'Built for the browser tabs millions of teams already use. No bot that phones into every meeting.' },
  { t: 'Workspaces', d: 'Keep meetings grouped by company or project so search and history stay tidy.' },
  { t: 'Transcript after processing', d: 'Once capture finishes, Paper turns audio into text you can search. You won’t see rolling captions inside the tab during the meeting.' },
  { t: 'Search later', d: 'Find “who promised what?” without scrubbing the full recording.' },
  { t: 'Email when ready', d: 'Optional summaries or transcript delivery when you turn notifications on.' },
  { t: 'Crash-proof uploads', d: 'Audio is saved locally first and retried until it reaches Paper, even after a crash or a lost connection.' },
  { t: 'Background processing', d: 'Heavy work like transcription runs off the tab so Chrome stays responsive during the day.' },
  {
    t: 'Meeting-aware assistant',
    d: 'Ask questions grounded in that meeting’s transcript after processing instead of generic chat filler.',
  },
] as const;

export function FeaturesBento() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktWide} py-14 sm:py-20`}>
        <p className={mktKickerPill}>What you get</p>
        <h2 className={mktSectionTitle}>
          Everything you need. <span className="text-neutral-500">Nothing that gets in the way.</span>
        </h2>
        <div className="mt-10 grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {features.map((f) => (
            <div
              key={f.t}
              className="rounded-2xl border border-neutral-200 bg-neutral-50/60 p-6 transition hover:border-neutral-300"
            >
              <h3 className="font-sans text-base font-semibold text-neutral-900">{f.t}</h3>
              <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{f.d}</p>
            </div>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
