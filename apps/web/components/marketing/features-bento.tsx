import { MotionSection } from '@/components/marketing/motion-section';
import { mktContainer, mktKickerPill, mktSerifTitle } from '@/lib/marketing';

const features = [
  { t: 'Meet, Teams & Zoom (in Chrome)', d: 'Built for the browser tabs millions of teams already use. No bot that phones into every meeting.' },
  { t: 'Workspaces', d: 'Keep meetings grouped by company or project so search and history stay tidy.' },
  { t: 'Transcript after processing', d: 'Once capture finishes, Paper turns audio into text you can search. You won’t see rolling captions inside the tab during the meeting.' },
  { t: 'Search later', d: 'Find “who promised what?” without scrubbing the full recording.' },
  { t: 'Email when ready', d: 'Optional summaries or transcript delivery when you turn notifications on.' },
  { t: 'Fast responses', d: 'Backed by a modern API so the app stays quick as you browse meetings and threads.' },
  { t: 'Background processing', d: 'Heavy work like transcription runs off the tab so Chrome stays responsive during the day.' },
  {
    t: 'Meeting-aware assistant',
    d: 'Ask questions grounded in that meeting’s transcript after processing instead of generic chat filler.',
  },
] as const;

export function FeaturesBento() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktContainer} pt-16 pb-8 sm:pt-20 sm:pb-10`}>
        <p className={mktKickerPill}>What you get</p>
        <h2 className={`${mktSerifTitle} text-3xl sm:text-4xl`}>
          Everything you need for smarter meetings in Chrome
        </h2>
        <div className="mt-10 grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => (
            <div
              key={f.t}
              className="rounded-xl border border-neutral-200 bg-neutral-50/50 p-5 transition hover:border-neutral-300"
            >
              <h3 className="font-sans text-sm font-semibold text-neutral-900">{f.t}</h3>
              <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-800">{f.d}</p>
            </div>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
