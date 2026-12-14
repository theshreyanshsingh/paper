import { mktKickerPill, mktSectionTitle } from '@/lib/marketing';
import { MotionSection } from '@/components/marketing/motion-section';
import { homeFaqEntries } from '@/lib/home-faq';

function IconChevron({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function FaqSection() {
  return (
    <MotionSection id="faq">
      <div className="mx-auto w-full min-w-0 max-w-3xl px-4 py-16 sm:px-6 sm:py-20">
        <div className="text-center">
          <p className={mktKickerPill}>FAQ</p>
          <h2 className={mktSectionTitle}>Frequently asked questions</h2>
        </div>
        <div className="mt-8 space-y-3 md:mt-10 md:space-y-4">
          {homeFaqEntries.map((f) => (
            <details
              key={f.q}
              className="paper-faq group rounded-xl border border-neutral-200 bg-white px-4 py-1 open:border-neutral-400 open:pb-3"
            >
              <summary className="flex min-h-11 cursor-pointer list-none items-center py-2 justify-between gap-4 pr-0 text-left [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 font-sans text-sm font-medium leading-snug text-neutral-900">
                  {f.q}
                </span>
                <IconChevron className="paper-faq-chevron mt-0.5 h-5 w-5 shrink-0 text-neutral-500 transition-transform duration-200" />
              </summary>
              <p className="mt-2 px-0 pb-1 font-sans text-sm leading-relaxed text-neutral-800">
                {f.a}
              </p>
            </details>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
