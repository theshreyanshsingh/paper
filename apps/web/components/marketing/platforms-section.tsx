import { DoodleIcon } from '@/components/marketing/doodles';
import { MotionSection } from '@/components/marketing/motion-section';
import { mktCard, mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

const platforms = [
  {
    name: 'Google Meet',
    body: 'Open Meet in Chrome and press Record in Paper. It captures the call audio from that tab.',
  },
  {
    name: 'Microsoft Teams',
    body: 'Join Teams on the web the way you already do. Nobody new shows up in the participant list.',
  },
  {
    name: 'Zoom on the web',
    body: 'Use Zoom’s browser client and Paper records the tab. The Zoom desktop app is out of reach for a Chrome extension.',
  },
] as const;

export function PlatformsSection() {
  return (
    <MotionSection>
      <div className={`${mktWide} py-14 sm:py-20`}>
        <div className="mx-auto max-w-2xl text-center">
          <p className={mktKickerPill}>Works where you meet</p>
          <h2 className={mktSectionTitle}>
            Your calls, <span className="text-neutral-500">wherever they happen in Chrome.</span>
          </h2>
        </div>
        <div className="mt-12 grid gap-4 md:grid-cols-3">
          {platforms.map((p) => (
            <article key={p.name} className={`${mktCard} p-6`}>
              <div className="flex items-center gap-2">
                <DoodleIcon name="check" className="h-6 w-6 shrink-0 text-neutral-900" />
                <h3 className="font-sans text-lg font-semibold tracking-tight text-neutral-900">
                  {p.name}
                </h3>
              </div>
              <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{p.body}</p>
            </article>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
