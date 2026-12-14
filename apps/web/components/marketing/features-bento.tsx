import { DoodleIcon, type DoodleIconName } from '@/components/marketing/doodles';
import { MotionSection } from '@/components/marketing/motion-section';
import { Sketch } from '@/components/marketing/sketch';
import { mktCard, mktIconWiggle, mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

const features: { icon: DoodleIconName; t: string; d: string }[] = [
  {
    icon: 'saved',
    t: 'Crash-proof recording',
    d: 'The recording is saved on your computer first, and the upload picks up where it left off after a crash or a lost connection.',
  },
  {
    icon: 'search',
    t: 'Find any meeting',
    d: 'Search your meetings by title or link, then jump straight to the transcript and summary.',
  },
  {
    icon: 'globe',
    t: 'Translations',
    d: 'Translate a transcript and its summary into another language when your team needs it.',
  },
  {
    icon: 'people',
    t: 'Share with teammates',
    d: 'Share a single recording, or invite people into a workspace to see its meetings.',
  },
  {
    icon: 'mail',
    t: 'Email when it’s ready',
    d: 'Paper emails you when the summary is ready. Add attendees’ emails before you record, and they get a link to it too.',
  },
  {
    icon: 'clock',
    t: 'Runs in the background',
    d: 'Transcription and summaries run on Paper’s servers, not on your laptop.',
  },
];

export function FeaturesBento() {
  return (
    <MotionSection>
      <div className={`${mktWide} py-14 sm:py-20`}>
        <p className={mktKickerPill}>The details</p>
        <h2 className={mktSectionTitle}>
          Everything you need.{' '}
          <span className="text-neutral-500">Nothing that gets in the way.</span>
        </h2>
        <Sketch className="mt-10 grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => (
            <div key={f.t} className={`${mktCard} p-6`}>
              <DoodleIcon name={f.icon} className={`${mktIconWiggle} h-10 w-10 text-neutral-900`} />
              <h3 className="mt-4 font-sans text-base font-semibold text-neutral-900">{f.t}</h3>
              <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{f.d}</p>
            </div>
          ))}
        </Sketch>
      </div>
    </MotionSection>
  );
}
