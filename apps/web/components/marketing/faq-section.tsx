import { mktContainer, mktKickerPill, mktSerifTitle } from '@/lib/marketing';
import { MotionSection } from '@/components/marketing/motion-section';

const faq = [
  { q: 'Is Paper self-hostable?', a: 'Yes. Apache-2.0, with optional local Redis, Cloudflare D1/R2, and documented bindings.' },
  { q: 'How does transcript email work?', a: 'Opt-in, idempotent Resend API calls. Bring your own domain and key.' },
  { q: 'Do you see my meetings in the cloud?', a: 'Only what you run on your infrastructure. The plan assumes you bring keys and data plane.' },
  { q: 'What about Google Meet/Teams/Zoom desktop apps?', a: 'The Chrome extension targets in-browser clients; native clients need a different capture story.' },
] as const;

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
    <MotionSection className="bg-white">
      <div className={`${mktContainer} py-20`}>
        <p className={mktKickerPill}>FAQ</p>
        <h2 className={`${mktSerifTitle} text-3xl sm:text-4xl md:text-5xl`}>
          Frequently asked questions
        </h2>
        <div className="mt-8 space-y-3 md:mt-10 md:space-y-4">
          {faq.map((f) => (
            <details
              key={f.q}
              className="paper-faq group rounded-2xl border border-neutral-200 bg-white p-4 open:border-neutral-300 open:shadow-sm md:p-5"
            >
              <summary className="flex cursor-pointer list-none items-start justify-between gap-4 pr-0 text-left [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 font-sans text-sm font-medium leading-snug text-neutral-900">
                  {f.q}
                </span>
                <IconChevron className="paper-faq-chevron mt-0.5 h-5 w-5 shrink-0 text-neutral-500 transition-transform duration-200" />
              </summary>
              <p className="mt-3 font-sans text-sm leading-relaxed text-neutral-800">{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
