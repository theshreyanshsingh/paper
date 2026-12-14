import { MotionSection } from '@/components/marketing/motion-section';
import { mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

const platforms = [
  {
    name: 'Google Meet',
    body: 'Open Meet in Chrome and start Paper from the toolbar. Paper captures the call audio from that tab.',
  },
  {
    name: 'Microsoft Teams',
    body: 'Join Teams on the web the way you already do. No meeting bot and no extra participant in the call.',
  },
  {
    name: 'Zoom (web client)',
    body: 'Use Zoom’s browser client and Paper records the tab. The desktop Zoom app is outside what a Chrome extension can capture.',
  },
] as const;

export function PlatformsSection() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktWide} py-14 sm:py-20`}>
        <div className="mx-auto max-w-2xl text-center">
          <p className={mktKickerPill}>Works where you meet</p>
          <h2 className={mktSectionTitle}>
            Your calls, <span className="text-neutral-500">wherever they happen in Chrome</span>
          </h2>
        </div>
        <div className="mt-12 grid gap-4 md:grid-cols-3">
          {platforms.map((p) => (
            <article key={p.name} className="rounded-2xl border border-neutral-200 bg-neutral-50/60 p-6">
              <h3 className="font-sans text-lg font-semibold tracking-tight text-neutral-900">{p.name}</h3>
              <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{p.body}</p>
            </article>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
