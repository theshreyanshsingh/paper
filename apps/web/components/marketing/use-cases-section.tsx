import { MotionSection } from '@/components/marketing/motion-section';
import { mktCard, mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

const cases = [
  {
    title: 'Sales and customer calls',
    body: 'Keep a record of what was promised, the pricing discussed, and the next steps.',
  },
  {
    title: 'Hiring and interviews',
    body: 'Base debriefs on what candidates actually said, not on what the panel remembers.',
  },
  {
    title: 'Team syncs and planning',
    body: 'Keep decisions and owners visible when standups and planning meetings pile up.',
  },
  {
    title: 'Conversations where wording matters',
    body: 'Go back to the exact words in the transcript instead of relying on a loose summary.',
  },
  {
    title: 'Training and handoffs',
    body: 'Help new people ramp up with the walkthroughs and explanations from real meetings.',
  },
  {
    title: 'Teams across time zones',
    body: 'Missing a meeting doesn’t mean missing what was said. The recording and transcript wait in your workspace.',
  },
] as const;

export function UseCasesSection() {
  return (
    <MotionSection>
      <div className={`${mktWide} py-14 sm:py-20`}>
        <p className={mktKickerPill}>Use cases</p>
        <h2 className={mktSectionTitle}>
          Built for the meetings <span className="text-neutral-500">you need to remember.</span>
        </h2>
        <p className="mt-4 max-w-2xl font-sans text-base leading-relaxed text-neutral-600">
          Paper fits wherever a call produces commitments and details you need after it ends.
        </p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cases.map((c, i) => (
            <article key={c.title} className={`${mktCard} p-6`}>
              <p className="font-sans text-xs font-medium tabular-nums text-neutral-400">
                {String(i + 1).padStart(2, '0')}
              </p>
              <h3 className="mt-2 font-sans text-base font-semibold text-neutral-900">{c.title}</h3>
              <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{c.body}</p>
            </article>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
