import {
  CircleScribble,
  DoodleIcon,
  HeroDoodle,
  ScribbleUnderline,
} from '@/components/marketing/doodles';
import { IconChrome } from '@/components/marketing/icon-chrome';
import { MotionSection } from '@/components/marketing/motion-section';
import { Sketch } from '@/components/marketing/sketch';
import { chromeExtensionUrl, mktButton, mktWide } from '@/lib/marketing';

const platforms = ['Google Meet', 'Microsoft Teams', 'Zoom on the web'] as const;

export function HeroSection() {
  return (
    <MotionSection className="relative overflow-hidden">
      {/* Faint notebook dot grid behind the hero, fading out downwards */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[38rem] bg-[radial-gradient(rgb(23_23_23/0.10)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:linear-gradient(to_bottom,black_30%,transparent)]"
      />
      <div className={`${mktWide} relative pt-14 pb-12 sm:pt-20 md:pt-24`}>
        <div className="relative mx-auto flex max-w-3xl flex-col items-center text-center">
          <Sketch className="pointer-events-none absolute inset-0 hidden xl:block" delayMs={900}>
            <DoodleIcon
              name="sparkle"
              className="absolute -left-20 top-24 h-10 w-10 text-neutral-400"
            />
            <DoodleIcon
              name="mic"
              className="absolute -right-24 top-6 h-14 w-14 text-neutral-400"
            />
            <DoodleIcon
              name="chat"
              className="absolute -right-12 top-52 h-11 w-11 text-neutral-300"
            />
          </Sketch>

          <a
            href="#how-it-works"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-neutral-300 bg-white px-3 py-1.5 font-sans text-xs font-medium text-neutral-700 transition hover:border-neutral-500"
          >
            New: recordings survive crashes and dropped Wi‑Fi <span aria-hidden>→</span>
          </a>
          <h1 className="mt-6 font-sans text-balance text-3xl font-semibold leading-[1.08] tracking-tight text-neutral-900 sm:text-[2.5rem] md:text-[3.125rem]">
            Be in the meeting.{' '}
            <span className="whitespace-nowrap">
              Paper{' '}
              <span className="relative inline-block">
                takes the notes.
                <ScribbleUnderline className="scribble-in absolute -bottom-2 left-0 h-3 w-full text-neutral-900 sm:-bottom-3 sm:h-4" />
              </span>
            </span>
          </h1>
          <p className="mt-7 max-w-xl text-balance font-sans text-base leading-relaxed text-neutral-600 sm:text-lg">
            Paper records Google Meet, Microsoft Teams, and Zoom calls from your Chrome tab. When
            the call ends, you get the recording, a full transcript, and a summary with the action
            items.{' '}
            <Sketch
              as="span"
              className="relative mx-3 inline-block whitespace-nowrap font-medium text-neutral-900"
              delayMs={1100}
            >
              No bot joins your call.
              <CircleScribble className="pointer-events-none absolute -left-4 -top-2 h-[calc(100%+1rem)] w-[calc(100%+2rem)] text-neutral-500" />
            </Sketch>
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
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
          <p className="mt-6 font-sans text-xs text-neutral-500">
            Works in Chrome with{' '}
            {platforms.map((p, i) => (
              <span key={p}>
                <span className="text-neutral-800">{p}</span>
                {i < platforms.length - 2 ? ', ' : i === platforms.length - 2 ? ', and ' : ''}
              </span>
            ))}
          </p>
        </div>

        <Sketch className="mx-auto mt-14 max-w-5xl text-neutral-900" delayMs={200}>
          <HeroDoodle className="hidden h-auto w-full sm:block" />
          <HeroDoodle variant="sheet" className="mx-auto block h-auto w-full max-w-xs sm:hidden" />
        </Sketch>
      </div>
    </MotionSection>
  );
}
