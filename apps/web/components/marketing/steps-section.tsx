import { FeatureGlyph, type GlyphIcon, type GlyphTone } from '@/components/marketing/feature-glyph';

const stepLook: { tone: GlyphTone; icon: GlyphIcon }[] = [
  { tone: 'lime', icon: 'puzzle' },
  { tone: 'orange', icon: 'tab' },
  { tone: 'violet', icon: 'lines' },
];
import { MotionSection } from '@/components/marketing/motion-section';
import { mktKickerPill, mktSectionTitle, mktSerifTitle, mktWide } from '@/lib/marketing';

const steps = [
  {
    n: '01',
    title: 'Add Paper to Chrome',
    text: 'One click from our site. Paper only runs when you’re in a supported meeting tab. You stay in control.',
  },
  {
    n: '02',
    title: 'Join the call as usual',
    text: 'Open Meet, Teams, or Zoom in the browser. Paper captures audio from the tab (with clear consent cues) and saves what you need for later.',
  },
  {
    n: '03',
    title: 'Use transcripts after processing',
    text: 'Jump back to highlights, search something someone said, or ask for a recap once the transcript is ready, without replaying an hour-long recording.',
  },
] as const;

export function StepsSection() {
  return (
    <MotionSection className="bg-white" id="how-it-works">
      <div className={`${mktWide} py-14 sm:py-20`}>
        <div className="flex flex-col items-center text-center">
          <p className={mktKickerPill}>How it works</p>
          <h2 className={mktSectionTitle}>
            Get started in minutes.
            <br />
            <span className="text-neutral-500">Three steps to your first recap.</span>
          </h2>
        </div>
        <div className="mt-12 overflow-hidden rounded-[1.5rem] border border-neutral-200 bg-neutral-50/60 sm:mt-16">
          <div className="grid grid-cols-1 md:grid-cols-3">
            {steps.map((s, i) => (
              <div
                key={s.n}
                className={`p-8 md:p-10 ${i > 0 ? 'md:border-l md:border-neutral-200' : ''}`}
              >
                <div className="flex items-center gap-3">
                  <FeatureGlyph tone={stepLook[i]!.tone} icon={stepLook[i]!.icon} className="h-12 w-12" />
                  <p className="font-sans text-sm font-medium text-neutral-500">Step {s.n}</p>
                </div>
                <h3
                  className={`${mktSerifTitle} mt-4 text-left text-lg sm:text-xl`}
                >
                  {s.title}
                </h3>
                <p className="mt-3 text-left font-sans text-sm leading-relaxed text-neutral-600">
                  {s.text}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </MotionSection>
  );
}
