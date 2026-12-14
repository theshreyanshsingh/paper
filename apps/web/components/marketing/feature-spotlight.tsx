import type { ReactNode } from 'react';
import { MotionSection } from '@/components/marketing/motion-section';
import { mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

type Props = {
  kicker: string;
  /** First line of the heading (dark). */
  title: string;
  /** Second line of the heading (muted). */
  subtitle?: string;
  body: string;
  /** Short supporting points shown under the body. */
  points?: readonly string[];
  align: 'left' | 'right';
  /** Custom illustration shown next to the copy. */
  graphic: ReactNode;
  id?: string;
};

export function FeatureSpotlight({
  kicker,
  title,
  subtitle,
  body,
  points,
  align,
  graphic,
  id,
}: Props) {
  return (
    <MotionSection className="bg-white" id={id}>
      <div
        className={`${mktWide} flex flex-col gap-8 py-14 sm:py-20 lg:flex-row lg:items-center lg:gap-16 ${
          align === 'right' ? 'lg:flex-row-reverse' : ''
        }`}
      >
        <div className="min-w-0 max-w-2xl lg:w-[42%] lg:max-w-none">
          <p className={mktKickerPill}>{kicker}</p>
          <h2 className={mktSectionTitle}>
            {title}
            {subtitle ? (
              <>
                <br />
                <span className="text-neutral-500">{subtitle}</span>
              </>
            ) : null}
          </h2>
          <p className="mt-5 font-sans text-base leading-relaxed text-neutral-600">{body}</p>
          {points && points.length > 0 ? (
            <ul className="mt-6 space-y-2.5">
              {points.map((p) => (
                <li key={p} className="flex items-start gap-2.5 font-sans text-sm leading-relaxed text-neutral-800">
                  <svg
                    aria-hidden
                    viewBox="0 0 20 20"
                    className="mt-0.5 h-4 w-4 shrink-0 text-neutral-900"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="m5 10.5 3.2 3L15 7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="min-w-0 flex-1">
          <div className="rounded-[1.5rem] border border-neutral-200 bg-neutral-50 p-3 sm:p-5">{graphic}</div>
        </div>
      </div>
    </MotionSection>
  );
}
