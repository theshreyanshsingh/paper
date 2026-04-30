import { IconChrome } from '@/components/marketing/icon-chrome';
import { MotionSection } from '@/components/marketing/motion-section';
import { chromeExtensionUrl, mktButton, mktContainer, mktSerifTitle } from '@/lib/marketing';

export function FinalCtaSection() {
  return (
    <MotionSection className="bg-white py-16 sm:py-20">
      <div className={`${mktContainer} text-center`}>
        <h2 className={`${mktSerifTitle} text-3xl sm:text-4xl`}>Try Paper on your next call</h2>
        <p className="mt-2 font-sans text-sm text-neutral-800">
          Install takes less than a minute. Join Meet, Teams, or Zoom in the browser like you already do. After the call,
          open Paper for the recording and processed transcript.
        </p>
        <div className="mt-8 flex justify-center">
          <a
            className={`${mktButton} max-w-md gap-2 text-left leading-snug sm:max-w-lg sm:text-balance sm:text-center`}
            href={chromeExtensionUrl}
            rel="noreferrer"
            target="_blank"
          >
            <IconChrome className="h-5 w-5 shrink-0" />
            <span>Add Paper to Chrome</span>
          </a>
        </div>
      </div>
    </MotionSection>
  );
}
