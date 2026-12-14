import Link from 'next/link';
import { DoodleIcon, type DoodleIconName } from '@/components/marketing/doodles';
import { MotionSection } from '@/components/marketing/motion-section';
import { Sketch } from '@/components/marketing/sketch';
import { mktCard, mktIconWiggle, mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

const items: { icon: DoodleIconName; t: string; d: string }[] = [
  {
    icon: 'people',
    t: 'No bot in your meeting',
    d: 'Paper never joins the call as a participant. It runs in your Chrome and records the meeting tab you’re on.',
  },
  {
    icon: 'mic',
    t: 'Recording starts when you say so',
    d: 'Nothing is captured until you press Record, and the Paper panel shows a running timer until you stop.',
  },
  {
    icon: 'saved',
    t: 'Nothing lost in transit',
    d: 'The recording is saved on your computer first and uploaded with automatic retries, so a crash or dropped connection doesn’t lose the call.',
  },
  {
    icon: 'lock',
    t: 'Your workspace, your data',
    d: 'Recordings and transcripts stay in your workspace. The privacy policy explains what is stored and why.',
  },
];

export function PrivacySection() {
  return (
    <MotionSection id="privacy">
      <div className={`${mktWide} py-14 sm:py-20`}>
        <div className="max-w-2xl">
          <p className={mktKickerPill}>Privacy and reliability</p>
          <h2 className={mktSectionTitle}>
            Private by design. <span className="text-neutral-500">Reliable when it matters.</span>
          </h2>
        </div>
        <Sketch className="mt-10 grid gap-4 sm:grid-cols-2">
          {items.map((i) => (
            <div key={i.t} className={`${mktCard} flex gap-4 p-6`}>
              <DoodleIcon
                name={i.icon}
                className={`${mktIconWiggle} h-10 w-10 shrink-0 text-neutral-900`}
              />
              <div>
                <h3 className="font-sans text-base font-semibold text-neutral-900">{i.t}</h3>
                <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{i.d}</p>
              </div>
            </div>
          ))}
        </Sketch>
        <p className="mt-6 max-w-2xl font-sans text-sm leading-relaxed text-neutral-600">
          Always let people know when you’re recording, and follow the recording rules where you and
          they are.{' '}
          <Link
            href="/privacy"
            className="inline-flex min-h-11 items-center font-medium text-neutral-900 underline decoration-neutral-400 underline-offset-4 hover:decoration-neutral-900"
          >
            Read the privacy policy →
          </Link>
        </p>
      </div>
    </MotionSection>
  );
}
