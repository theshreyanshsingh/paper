import { MotionSection } from '@/components/marketing/motion-section';
import { mktContainer, mktKickerPill, mktSerifTitle } from '@/lib/marketing';

const quotes = [
  {
    name: 'Avery Chen',
    handle: '@avery',
    text: 'The landing layout hits the same bar as the best product sites—without pretending meetings are “solved by AI” in a chat box.',
  },
  {
    name: 'Riley Park',
    handle: '@riley',
    text: 'Workspace-scoped vectors and a real transcript path finally make “ask the copilot” feel accountable.',
  },
  {
    name: 'Morgan Price',
    handle: '@morgan',
    text: 'Self-hosting with compose + D1/Workers in the plan is the transparency we wanted from day one.',
  },
] as const;

export function TestimonialsSection() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktContainer} py-16 sm:py-20`}>
        <p className={mktKickerPill}>What people are saying</p>
        <h2 className={`${mktSerifTitle} text-3xl sm:text-4xl`}>Loved by builders.</h2>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {quotes.map((q) => (
            <article
              key={q.handle}
              className="rounded-xl border border-neutral-200 bg-neutral-50/80 p-5 font-sans text-sm leading-relaxed text-neutral-800"
            >
              <p>“{q.text}”</p>
              <p className="mt-4 text-sm text-neutral-600">
                {q.name} <span className="text-neutral-800">{q.handle}</span>
              </p>
            </article>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
