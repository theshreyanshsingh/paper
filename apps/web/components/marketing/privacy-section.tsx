import Link from 'next/link';
import { MotionSection } from '@/components/marketing/motion-section';
import { mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

const items = [
  {
    t: 'No bot in your meeting',
    d: 'Paper never joins the call as a guest. It runs in your Chrome and captures the tab you choose.',
  },
  {
    t: 'You decide when it records',
    d: 'Recording starts only when you press start, and the toolbar shows when Paper is listening.',
  },
  {
    t: 'Nothing gets lost in transit',
    d: 'Audio is saved on your computer first and uploaded with automatic retries, so a crash or dropped connection doesn’t lose the call.',
  },
  {
    t: 'Your workspace, your data',
    d: 'Recordings and transcripts stay organized in your own workspace. The privacy policy explains exactly what is stored and why.',
  },
] as const;

export function PrivacySection() {
  return (
    <MotionSection className="bg-white" id="privacy">
      <div className={`${mktWide} py-14 sm:py-20`}>
        <div className="rounded-[2rem] border border-neutral-200 bg-neutral-50/70 px-6 py-12 sm:px-10 md:px-14">
          <div className="max-w-2xl">
            <p className={mktKickerPill}>Privacy & reliability</p>
            <h2 className={mktSectionTitle}>
              Private by design. <span className="text-neutral-500">Reliable when it matters.</span>
            </h2>
          </div>
          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            {items.map((i) => (
              <div key={i.t} className="rounded-2xl border border-neutral-200 bg-white p-6">
                <h3 className="font-sans text-base font-semibold text-neutral-900">{i.t}</h3>
                <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{i.d}</p>
              </div>
            ))}
          </div>
          <Link
            href="/privacy"
            className="mt-6 inline-flex min-h-11 items-center font-sans text-sm font-medium text-neutral-900 underline-offset-4 hover:underline"
          >
            Read the privacy policy →
          </Link>
        </div>
      </div>
    </MotionSection>
  );
}
