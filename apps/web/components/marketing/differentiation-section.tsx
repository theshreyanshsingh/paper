import { MotionSection } from '@/components/marketing/motion-section';
import { mktContainer, mktSerifTitle } from '@/lib/marketing';

const items = [
  {
    t: 'Your video app stays the meeting room',
    d: 'Paper does not replace Meet, Teams, or Zoom. You join in the browser like today while Paper captures audio from that Chrome tab.',
  },
  {
    t: 'Capture you choose to turn on',
    d: 'Recording stays visible on your side: you control when Paper listens. Desktop Zoom or Teams apps outside Chrome are out of scope for this extension.',
  },
  {
    t: 'Answers tied to real dialogue',
    d: 'Search and assistant prompts pull from your workspace and that meeting transcript so replies trace back to what people actually said.',
  },
] as const;

export function DifferentiationSection() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktContainer} py-16 sm:py-20`}>
        <h2 className={`${mktSerifTitle} text-3xl sm:text-4xl`}>How Paper fits in</h2>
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
