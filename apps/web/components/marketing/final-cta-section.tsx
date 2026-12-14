import Link from 'next/link';
import { IconChrome } from '@/components/marketing/icon-chrome';
import { MotionSection } from '@/components/marketing/motion-section';
import { chromeExtensionUrl, mktButton, mktSectionTitle, mktWide } from '@/lib/marketing';

export function FinalCtaSection() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktWide} py-14 sm:py-20`}>
        <div className="rounded-[2rem] border border-neutral-200 bg-[radial-gradient(ellipse_70%_80%_at_50%_0%,rgba(15,23,42,0.06),transparent_70%)] px-6 py-16 text-center sm:px-10">
          <h2 className={mktSectionTitle}>
            Stop taking notes during calls.
            <br />
            <span className="text-neutral-500">Try Paper on your next meeting.</span>
          </h2>
          <p className="mx-auto mt-5 max-w-xl font-sans text-base leading-relaxed text-neutral-600">
            Install takes less than a minute. Join Meet, Teams, or Zoom in the browser like you already do, then open
            Paper for the recording and transcript.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <a className={`${mktButton} gap-2 px-3 py-1.5`} href={chromeExtensionUrl} rel="noreferrer" target="_blank">
              <IconChrome className="h-5 w-5 shrink-0" />
              <span>Add Paper to Chrome</span>
            </a>
            <Link className={`${mktButton} px-3 py-1.5`} href="/login">
              Open the web app
            </Link>
          </div>
        </div>
      </div>
    </MotionSection>
  );
}
