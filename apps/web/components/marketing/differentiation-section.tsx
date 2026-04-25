import { MotionSection } from '@/components/marketing/motion-section';
import { mktContainer, mktKickerPill, mktSerifTitle } from '@/lib/marketing';

const items = [
  { t: 'Not a meeting client', d: 'Paper does not replace Meet/Teams/Zoom. It helps you in the tab you already use.' },
  { t: 'Not “magic listening”', d: 'You consent to capture. Desktop native clients are out of scope for the extension v1.' },
  { t: 'Not a single vague chat', d: 'The copilot is scoped to a workspace+meeting with traceable tool calls and vectors.' },
] as const;

export function DifferentiationSection() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktContainer} py-16 sm:py-20`}>
        <p className={mktKickerPill}>Clarity</p>
        <h2 className={`${mktSerifTitle} text-3xl sm:text-4xl`}>What Paper is not</h2>
        <div className="mt-8 space-y-3">
          {items.map((i) => (
            <div key={i.t} className="rounded-2xl border border-neutral-200 bg-white p-5">
              <h3 className="font-sans text-sm font-semibold text-neutral-900">{i.t}</h3>
              <p className="mt-1 font-sans text-sm leading-relaxed text-neutral-800">{i.d}</p>
            </div>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
