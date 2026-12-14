import { MotionSection } from '@/components/marketing/motion-section';
import { FeatureGlyph, glyphPalette, type GlyphIcon, type GlyphTone } from '@/components/marketing/feature-glyph';
import { mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';

const crew: { name: string; tag: string; tone: GlyphTone; icon: GlyphIcon; body: string; when: string }[] = [
  {
    name: 'Record',
    tag: 'Capture',
    tone: 'orange',
    icon: 'mic',
    body: 'Paper records the Chrome tab where your call runs and saves audio on your computer first, so nothing is lost if Wi‑Fi drops.',
    when: 'When you press record',
  },
  {
    name: 'Transcribe',
    tag: 'Transcript',
    tone: 'violet',
    icon: 'lines',
    body: 'Paper turns the recording into a timestamped, searchable transcript and a summary with topics and decisions.',
    when: 'After the call ends',
  },
  {
    name: 'Ask',
    tag: 'Assistant',
    tone: 'teal',
    icon: 'chat',
    body: 'Ask about any meeting: recaps, action items, who said what. Answers come straight from the transcript.',
    when: 'Whenever you ask',
  },
  {
    name: 'Organize',
    tag: 'Workspaces',
    tone: 'pink',
    icon: 'folder',
    body: 'Every meeting is filed into the right workspace, so your team can search past calls instead of re-asking.',
    when: 'On every new meeting',
  },
];

export function CrewSection() {
  return (
    <MotionSection className="bg-white">
      <div className={`${mktWide} py-14 sm:py-20`}>
        <p className={mktKickerPill}>After every call</p>
        <h2 className={mktSectionTitle}>
          Record, transcribe, ask, <span className="text-neutral-500">and find it again later.</span>
        </h2>
        <p className="mt-4 max-w-2xl font-sans text-base leading-relaxed text-neutral-600">
          Everything that happens to a meeting in Paper, from the moment you press record.
        </p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {crew.map((m) => (
            <article
              key={m.name}
              className="relative overflow-hidden rounded-2xl border border-neutral-200 bg-white p-6"
              style={{ backgroundImage: `radial-gradient(120% 70% at 0% 0%, ${glyphPalette[m.tone].tint}, transparent 65%)` }}
            >
              <span
                aria-hidden
                className="pointer-events-none absolute -right-2 -top-6 select-none font-sans text-[7.5rem] font-bold leading-none text-neutral-900/[0.04]"
              >
                {m.name[0]}
              </span>
              <div className="relative flex items-start justify-between">
                <FeatureGlyph tone={m.tone} icon={m.icon} className="h-16 w-16" />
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
