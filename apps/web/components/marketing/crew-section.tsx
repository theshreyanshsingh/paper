import { MotionSection } from '@/components/marketing/motion-section';
import { PaperMascot, mascotPalette, type MascotProp, type MascotTone } from '@/components/marketing/mascot';
import { mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

const crew: { name: string; tag: string; tone: MascotTone; prop: MascotProp; body: string; when: string }[] = [
  {
    name: 'Rec',
    tag: 'Capture',
    tone: 'orange',
    prop: 'mic',
    body: 'Records the Chrome tab where your call runs and saves audio on your computer first, so nothing is lost if Wi‑Fi drops.',
    when: 'When you press record',
  },
  {
    name: 'Scribe',
    tag: 'Transcript',
    tone: 'violet',
    prop: 'lines',
    body: 'Turns the recording into a timestamped, searchable transcript and a summary with topics and decisions.',
    when: 'After the call ends',
  },
  {
    name: 'Ask',
    tag: 'Assistant',
    tone: 'teal',
    prop: 'chat',
    body: 'Answers questions about any meeting — recaps, action items, who said what — straight from the transcript.',
    when: 'Whenever you ask',
  },
  {
    name: 'Keeper',
    tag: 'Workspaces',
    tone: 'pink',
    prop: 'folder',
    body: 'Files every meeting into the right workspace so your team can search past calls instead of re-asking.',
    when: 'On every new meeting',
  },
];

export function CrewSection() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktWide} py-14 sm:py-20`}>
        <p className={mktKickerPill}>Meet the crew</p>
        <h2 className={mktSectionTitle}>
          Four helpers, <span className="text-neutral-500">one less thing to remember.</span>
        </h2>
        <p className="mt-4 max-w-2xl font-sans text-base leading-relaxed text-neutral-600">
          Paper splits the work after every call into small jobs, each handled by its own helper.
        </p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {crew.map((m) => (
            <article
              key={m.name}
              className="relative overflow-hidden rounded-2xl border border-neutral-200 bg-white p-6"
              style={{ backgroundImage: `radial-gradient(120% 70% at 0% 0%, ${mascotPalette[m.tone].tint}, transparent 65%)` }}
            >
              <span
                aria-hidden
                className="pointer-events-none absolute -right-2 -top-6 select-none font-sans text-[7.5rem] font-bold leading-none text-neutral-900/[0.04]"
              >
                {m.name[0]}
              </span>
              <div className="relative flex items-start justify-between">
                <PaperMascot tone={m.tone} prop={m.prop} className="h-20 w-20" />
                <span className="rounded-full border border-neutral-200 bg-white px-2 py-0.5 font-sans text-xs text-neutral-600">
                  {m.tag}
                </span>
              </div>
              <h3 className="relative mt-5 font-sans text-lg font-semibold tracking-tight text-neutral-900">{m.name}</h3>
              <p className="relative mt-2 font-sans text-sm leading-relaxed text-neutral-600">{m.body}</p>
              <p className="relative mt-5 border-t border-neutral-200/80 pt-3 font-sans text-xs text-neutral-500">{m.when}</p>
            </article>
          ))}
        </div>
      </div>
    </MotionSection>
  );
}
