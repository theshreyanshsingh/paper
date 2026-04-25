import { MotionSection } from '@/components/marketing/motion-section';
import { mktContainer, mktKickerPill, mktSerifTitle } from '@/lib/marketing';

const cols = [
  { t: 'Extensible', d: 'Bring your own STT, models, and email domain. The queue contracts are just Zod.' },
  { t: 'Adaptable', d: 'D1+Workers+R2 in cloud; optional local Redis for job consumers on your machine.' },
  { t: 'Open Source', d: 'Apache-2.0. Fork, audit, and run without a Paper account. NOTICE lists third-party services.' },
] as const;

export function OpenSourceTriad() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktContainer} py-16 sm:py-20`}>
        <p className={mktKickerPill}>Open source</p>
        <h2 className={`${mktSerifTitle} text-3xl sm:text-4xl`}>Extensible, adaptable, open source.</h2>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {cols.map((c) => (
            <div key={c.t} className="rounded-2xl border border-neutral-200 bg-white p-6">
              <h3 className="font-sans text-sm font-semibold text-neutral-900">{c.t}</h3>
              <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-800">{c.d}</p>
            </div>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
