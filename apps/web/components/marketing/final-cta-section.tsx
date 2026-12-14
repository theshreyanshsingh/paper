import { InkBlobs, PlaneDoodle } from '@/components/marketing/doodles';
import { IconChrome } from '@/components/marketing/icon-chrome';
import { MotionSection } from '@/components/marketing/motion-section';
import { Sketch } from '@/components/marketing/sketch';
import { chromeExtensionUrl, mktButton, mktCard, mktSectionTitle, mktWide } from '@/lib/marketing';

export function FinalCtaSection() {
  return (
    <MotionSection>
      <div className={`${mktWide} py-14 sm:py-20`}>
        <div className={`${mktCard} relative overflow-hidden px-6 py-16 text-center sm:px-10`}>
          <InkBlobs
            id="cta-ink-a"
            className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 text-neutral-100"
          />
          <InkBlobs
            id="cta-ink-b"
            className="pointer-events-none absolute -bottom-28 -left-24 h-64 w-64 rotate-180 text-neutral-100"
          />
          <div className="relative">
            <Sketch className="mx-auto mb-6 h-16 w-32 text-neutral-900 sm:h-20 sm:w-40">
              <PlaneDoodle className="h-full w-full" />
            </Sketch>
            <h2 className={mktSectionTitle}>
              Stop taking notes in meetings.
              <br />
              <span className="text-neutral-500">Let Paper write them.</span>
            </h2>
            <p className="mx-auto mt-5 max-w-xl font-sans text-base leading-relaxed text-neutral-600">
              Add Paper to Chrome, sign in, and press Record on your next call. Afterwards
              you&rsquo;ll have the recording, the transcript, and a summary in your workspace.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <a
                className={`${mktButton} gap-2 px-3 py-1.5`}
                href={chromeExtensionUrl}
                rel="noreferrer"
                target="_blank"
              >
                <IconChrome className="h-5 w-5 shrink-0" />
                <span>Add Paper to Chrome</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </MotionSection>
  );
}
