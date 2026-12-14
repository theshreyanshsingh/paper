import { DoodleIcon, type DoodleIconName } from '@/components/marketing/doodles';
import { MotionSection } from '@/components/marketing/motion-section';
import { Sketch } from '@/components/marketing/sketch';
import { mktCard, mktIconWiggle, mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

/** Each fix describes shipped behaviour (extension capture + upload queue, jobs STT + summary, workspace). */
const pairs: { icon: DoodleIconName; problem: string; fix: string }[] = [
  {
    icon: 'transcript',
    problem: 'You type notes and miss half of what was said.',
    fix: 'Press Record and stay in the conversation. Paper writes the transcript and the summary when the call ends.',
  },
  {
    icon: 'people',
    problem: 'A note-taker bot joins, and everyone asks who it is.',
    fix: 'Paper records from your own Chrome tab, so no extra participant shows up in the call.',
  },
  {
    icon: 'saved',
    problem: 'Chrome crashes, and the recording is gone.',
    fix: 'Paper saves the recording on your computer every 20 seconds and finishes the upload when Chrome is back.',
  },
  {
    icon: 'check',
    problem: 'A week later, nobody remembers what was decided.',
    fix: 'Every summary lists the action items and key decisions, and you can ask Paper about any call.',
  },
];

export function ProblemsSection() {
  return (
    <MotionSection>
      <div className={`${mktWide} py-14 sm:py-20`}>
        <p className={mktKickerPill}>Sound familiar?</p>
        <h2 className={mktSectionTitle}>
          Meetings move fast. <span className="text-neutral-500">Notes don&rsquo;t keep up.</span>
        </h2>
        <Sketch className="mt-10 grid gap-4 sm:grid-cols-2" delayMs={150}>
          {pairs.map((p) => (
            <article key={p.problem} className={`${mktCard} flex flex-col p-6`}>
              <p className="font-sans text-base leading-relaxed text-neutral-600">
                <span className="sr-only">Problem: </span>
                <span className="sketch-strike">{p.problem}</span>
              </p>
              <div className="mt-5 flex gap-4 border-t border-dashed border-neutral-300 pt-5">
                <DoodleIcon
                  name={p.icon}
                  className={`${mktIconWiggle} h-9 w-9 shrink-0 text-neutral-900`}
                />
                <p className="font-sans text-base leading-relaxed text-neutral-900">
                  <span className="sr-only">With Paper: </span>
                  {p.fix}
                </p>
              </div>
            </article>
          ))}
        </Sketch>
      </div>
    </MotionSection>
  );
}
