import Link from 'next/link';
import { IconChrome } from '@/components/marketing/icon-chrome';
import { HeroGraphic } from '@/components/marketing/illustrations';
import { FeatureGlyph } from '@/components/marketing/feature-glyph';
import { MotionSection } from '@/components/marketing/motion-section';
import { chromeExtensionUrl, mktButton, mktWide } from '@/lib/marketing';

const platforms = ['Google Meet', 'Microsoft Teams', 'Zoom'] as const;

export function HeroSection() {
  return (
    <MotionSection className="relative overflow-hidden bg-white">
      {/* Soft backdrop behind the hero */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-0 h-[36rem] bg-[radial-gradient(ellipse_60%_60%_at_50%_0%,rgba(15,23,42,0.06),transparent_70%)]"
      />
      <div className={`${mktWide} relative pt-16 pb-12 sm:pt-20 md:pt-24`}>
        <div className="relative mx-auto flex max-w-3xl flex-col items-center text-center">
          <FeatureGlyph
            tone="orange"
            icon="mic"
            className="paper-float absolute -right-24 top-10 hidden h-20 w-20 xl:block"
          />
          <FeatureGlyph
            tone="violet"
            icon="chat"
            className="paper-float-slow absolute -left-24 top-40 hidden h-16 w-16 xl:block"
          />
          <a
            href="#how-it-works"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3 py-1.5 font-sans text-xs font-medium text-neutral-700 transition hover:border-neutral-300"
          >
            New: recordings survive crashes and dropped Wi‑Fi <span aria-hidden>→</span>
          </a>
          <h1 className="mt-6 font-sans text-balance text-4xl font-semibold leading-[1.05] tracking-tight text-neutral-900 sm:text-5xl md:text-6xl">
            Meeting notes from the browser tab you <span className="text-neutral-500">already use</span>
          </h1>
          <p className="mt-6 max-w-xl text-balance font-sans text-base leading-relaxed text-neutral-600 sm:text-lg">
            Record Meet, Teams, and Zoom right from Chrome. Get playback, a searchable transcript, and answers about
            every call. No bot joins your meeting.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <a className={`${mktButton} gap-2 px-3 py-1.5`} href={chromeExtensionUrl} rel="noreferrer" target="_blank">
              <IconChrome className="h-5 w-5 shrink-0" />
              <span>Add Paper to Chrome</span>
            </a>
            <Link className={`${mktButton} px-3 py-1.5`} href="/login">
              Open the web app
            </Link>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2 font-sans text-xs text-neutral-500">
            <span>Works in Chrome with</span>
            {platforms.map((p) => (
              <span key={p} className="rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-neutral-700">
                {p}
              </span>
            ))}
          </div>
        </div>

        <div className="mx-auto mt-14 max-w-5xl rounded-[1.75rem] border border-neutral-200 bg-neutral-50 p-2 sm:p-3">
          <HeroGraphic className="hidden h-auto w-full sm:block" />
          <HeroGraphic variant="panel" className="mx-auto block h-auto w-full max-w-sm sm:hidden" />
        </div>
      </div>
    </MotionSection>
  );
}
