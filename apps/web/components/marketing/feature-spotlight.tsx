import { MotionSection } from '@/components/marketing/motion-section';
import { mktContainer, mktKickerPill, mktSerifTitle } from '@/lib/marketing';

type Props = { kicker: string; title: string; body: string; align: 'left' | 'right' };

export function FeatureSpotlight({ kicker, title, body, align }: Props) {
  return (
    <MotionSection className="bg-white">
      <div
        className={`${mktContainer} flex flex-col gap-8 py-16 sm:py-20 md:flex-row md:items-center ${
          align === 'right' ? 'md:flex-row-reverse' : ''
        }`}
      >
        <div className="flex-1">
          <p className={mktKickerPill}>{kicker}</p>
          <h2 className={`${mktSerifTitle} text-2xl sm:text-3xl`}>{title}</h2>
          <p className="mt-4 font-sans text-sm leading-relaxed text-neutral-800">{body}</p>
        </div>
        <div className="h-40 flex-1 rounded-2xl bg-neutral-50 p-4 font-sans text-sm text-neutral-600 shadow-sm ring-1 ring-inset ring-neutral-200/80">
          <div className="flex h-full items-center justify-center text-center">
            Paper UI mock — replace with product shot
          </div>
        </div>
      </div>
    </MotionSection>
  );
}
