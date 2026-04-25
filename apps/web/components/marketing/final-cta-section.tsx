import { IconChrome } from '@/components/marketing/icon-chrome';
import { MotionSection } from '@/components/marketing/motion-section';
import { chromeExtensionUrl, mktButton, mktContainer, mktSerifTitle } from '@/lib/marketing';

export function FinalCtaSection() {
  return (
    <MotionSection className="bg-white py-16 sm:py-20">
      <div className={`${mktContainer} text-center`}>
        <h2 className={`${mktSerifTitle} text-3xl sm:text-4xl`}>Get started with Paper</h2>
        <p className="mt-2 font-sans text-sm text-neutral-800">
          Install the Chrome extension to begin capture; self-host the stack when you are ready.
        </p>
        <div className="mt-8 flex justify-center">
          <a
            className={`${mktButton} max-w-md gap-2 text-left leading-snug sm:max-w-lg sm:text-balance sm:text-center`}
            href={chromeExtensionUrl}
            rel="noreferrer"
            target="_blank"
          >
            <IconChrome className="h-5 w-5 shrink-0" />
            <span>Get started by installing the Chrome extension</span>
          </a>
        </div>
      </div>
    </MotionSection>
  );
}
