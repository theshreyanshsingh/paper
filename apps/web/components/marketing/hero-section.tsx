import { IconChrome } from '@/components/marketing/icon-chrome';
import { MotionSection } from '@/components/marketing/motion-section';
import { chromeExtensionUrl, mktButton, mktContainer, mktSerifTitle } from '@/lib/marketing';
import { heroLead, heroTagline, heroTitle } from '@/lib/seo';

export function HeroSection() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktContainer} py-20 sm:py-24 md:py-32`}>
        <div className="mx-auto flex w-full max-w-3xl flex-col items-center text-center">
          <p className="font-sans text-sm text-neutral-600">{heroTagline}</p>
          <h1
            className={`${mktSerifTitle} mt-4 text-4xl leading-[1.08] sm:text-5xl md:text-6xl`}
          >
            {heroTitle}
          </h1>
          <p className="mt-6 max-w-2xl font-sans text-sm leading-relaxed text-neutral-800">{heroLead}</p>
          <div className="mt-8 flex w-full justify-center">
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
      </div>
    </MotionSection>
  );
}
