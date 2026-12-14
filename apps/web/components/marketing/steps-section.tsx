import { DoodleArrow, DoodleIcon, type DoodleIconName } from '@/components/marketing/doodles';
import { MotionSection } from '@/components/marketing/motion-section';
import { Sketch } from '@/components/marketing/sketch';
import { mktCard, mktIconWiggle, mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

const steps: { n: string; icon: DoodleIconName; title: string; text: string }[] = [
  {
    n: '1',
    icon: 'install',
    title: 'Add Paper to Chrome',
    text: 'Install the extension from the Chrome Web Store and sign in to your Paper account.',
  },
  {
    n: '2',
    icon: 'meeting',
    title: 'Press Record in the meeting tab',
    text: 'Join Meet, Teams, or Zoom in Chrome as usual, open Paper, and press Record. The recording is saved on your computer as you go.',
  },
  {
    n: '3',
    icon: 'transcript',
    title: 'Read, replay, and ask',
    text: 'When the call ends, Paper writes the transcript and a summary. Replay any moment, or ask a question about the call.',
  },
];

export function StepsSection() {
  return (
    <MotionSection id="how-it-works">
      <div className={`${mktWide} py-14 sm:py-20`}>
        <div className="flex flex-col items-center text-center">
          <p className={mktKickerPill}>How it works</p>
          <h2 className={mktSectionTitle}>
            Three steps to your first summary.
            <br />
            <span className="text-neutral-500">No bots, no setup call.</span>
          </h2>
        </div>
        <Sketch className="mt-12 sm:mt-16">
          <ol className="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-10">
            {steps.map((s, i) => (
              <li key={s.n} className={`${mktCard} relative p-7`}>
                {i < steps.length - 1 ? (
                  <DoodleArrow className="absolute -right-11 top-12 z-10 hidden h-8 w-12 text-neutral-500 md:block" />
                ) : null}
                <div className="flex items-center justify-between">
                  <DoodleIcon
                    name={s.icon}
                    className={`${mktIconWiggle} h-12 w-12 text-neutral-900`}
                  />
                  <span
                    className="font-sans text-4xl font-semibold leading-none text-neutral-200"
                    aria-hidden
                  >
                    {s.n}
                  </span>
                </div>
                <h3 className="mt-5 font-sans text-lg font-semibold tracking-tight text-neutral-900">
                  <span className="sr-only">Step {s.n}: </span>
                  {s.title}
                </h3>
                <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{s.text}</p>
              </li>
            ))}
          </ol>
        </Sketch>
      </div>
    </MotionSection>
  );
}
