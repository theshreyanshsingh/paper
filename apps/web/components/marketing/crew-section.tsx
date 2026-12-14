import { DoodleIcon, type DoodleIconName } from '@/components/marketing/doodles';
import { MotionSection } from '@/components/marketing/motion-section';
import { Sketch } from '@/components/marketing/sketch';
import { mktCard, mktIconWiggle, mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

const stages: { name: string; icon: DoodleIconName; body: string; when: string }[] = [
  {
    name: 'Record',
    icon: 'mic',
    body: 'Records the meeting tab, plus your microphone if you switch it on. Every 20 seconds the recording is saved on your computer, so a crash or dropped Wi‑Fi doesn’t lose the call.',
    when: 'While you’re in the call',
  },
  {
    name: 'Transcribe',
    icon: 'transcript',
    body: 'Turns the recording into a timestamped transcript and a summary with the main topics, action items, and key decisions.',
    when: 'After the call ends',
  },
  {
    name: 'Ask',
    icon: 'chat',
    body: 'Ask for a recap, the next steps, or what was said about a topic. Answers come from the transcript, not guesswork.',
    when: 'Whenever you need it',
  },
  {
    name: 'Organize',
    icon: 'folder',
    body: 'Files every call in a workspace, so your team can find past meetings by name instead of asking around.',
    when: 'For every meeting',
  },
];

export function CrewSection() {
  return (
    <MotionSection>
      <div className={`${mktWide} py-14 sm:py-20`}>
        <p className={mktKickerPill}>After every call</p>
        <h2 className={mktSectionTitle}>
          Record, transcribe, ask,{' '}
          <span className="text-neutral-500">and find it again later.</span>
        </h2>
        <p className="mt-4 max-w-2xl font-sans text-base leading-relaxed text-neutral-600">
          What happens to a meeting in Paper, from the moment you press Record.
        </p>
        <Sketch className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {stages.map((m) => (
            <article key={m.name} className={`${mktCard} flex flex-col p-6`}>
              <DoodleIcon name={m.icon} className={`${mktIconWiggle} h-12 w-12 text-neutral-900`} />
              <h3 className="mt-5 font-sans text-lg font-semibold tracking-tight text-neutral-900">
                {m.name}
              </h3>
              <p className="mt-2 flex-1 font-sans text-sm leading-relaxed text-neutral-600">
                {m.body}
              </p>
              <p className="mt-5 border-t border-dashed border-neutral-300 pt-3 font-sans text-xs text-neutral-500">
                {m.when}
              </p>
            </article>
          ))}
        </Sketch>
      </div>
    </MotionSection>
  );
}
