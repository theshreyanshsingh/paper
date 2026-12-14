import { MotionSection } from '@/components/marketing/motion-section';
import { mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

const cases = [
  {
    title: 'Sales & customer calls',
    body: 'Turn calls into a searchable record of what was promised, pricing discussed, and next steps without a scramble for notes afterward.',
  },
  {
    title: 'Hiring & interviews',
    body: 'Capture key answers and panel discussion so debriefs are grounded in what candidates actually said, not memory.',
  },
  {
    title: 'Internal syncs & planning',
    body: 'Keep decisions and owners visible across teams when standups and planning meetings pile up during the week.',
  },
  {
    title: 'Compliance-heavy conversations',
    body: 'When wording matters, you get a stable transcript to revisit after processing, not a vague summary.',
  },
  {
    title: 'Training & handoffs',
    body: 'Help people ramp faster by tying explanations and walkthroughs to the meeting they happened in.',
  },
  {
    title: 'Cross-time-zone teams',
    body: 'Missing the meeting doesn’t mean missing the substance if the recording and transcript land in one workspace.',
  },
] as const;

export function UseCasesSection() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktWide} py-14 sm:py-20`}>
        <p className={mktKickerPill}>Use cases</p>
        <h2 className={mktSectionTitle}>
          Designed around <span className="text-neutral-500">how your team actually meets</span>
        </h2>
        <p className="mt-4 max-w-2xl font-sans text-base leading-relaxed text-neutral-600">
          Paper fits roles where meetings produce real commitments and detail you need after the call ends.
        </p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cases.map((c) => (
            <article
              key={c.title}
              className="rounded-2xl border border-neutral-200 bg-neutral-50/60 p-6 font-sans text-sm leading-relaxed text-neutral-800"
            >
              <h3 className="text-base font-semibold text-neutral-900">{c.title}</h3>
              <p className="mt-2 text-neutral-600">{c.body}</p>
            </article>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
