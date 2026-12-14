import type { Metadata } from 'next';
import { CircleScribble, DoodleIcon, DoodleRule } from '@/components/marketing/doodles';
import { MotionSection } from '@/components/marketing/motion-section';
import { PricingPlans } from '@/components/marketing/pricing-plans';
import { Sketch } from '@/components/marketing/sketch';
import { mktCard, mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';
import { cloudPrice, everyFeature, githubRepoUrl, pricingFaq } from '@/lib/pricing';
import { siteName, siteUrl } from '@/lib/seo';

const title = 'Pricing';
const socialTitle = `Pricing · ${siteName}`;
const description = `Self-host Paper for free, or use Paper Cloud for $${cloudPrice.monthly} per workspace a month with your own OpenRouter key. Every feature on both.`;

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: new URL('/pricing', siteUrl) },
  openGraph: { title: socialTitle, description, url: new URL('/pricing', siteUrl) },
};

const planRows: { label: string; self: string; cloud: string }[] = [
  { label: 'Price', self: 'Free', cloud: `$${cloudPrice.monthly}/month or $${cloudPrice.yearly}/year, per workspace` },
  { label: 'Recording, transcripts, summaries, Ask Paper', self: 'Included', cloud: 'Included' },
  { label: 'AI usage', self: 'Your OpenRouter key', cloud: 'Your OpenRouter key' },
  { label: 'Emails (meeting ready, weekly recap)', self: 'Your Resend account', cloud: 'Included' },
  { label: 'Hosting, storage, and updates', self: 'You run them', cloud: 'We run them' },
  { label: 'Chrome extension', self: 'Built for your server', cloud: 'Chrome Web Store' },
  { label: 'Source code', self: 'Open, AGPL-3.0', cloud: 'The same open code' },
];

const botRows: { label: string; paper: string; bot: string }[] = [
  { label: 'Who joins your call', paper: 'Nobody new', bot: 'A bot participant' },
  { label: 'How it records', paper: 'Your own Chrome tab', bot: 'A bot joins from the meeting link' },
  { label: 'What you pay for AI', paper: 'OpenRouter’s price, nothing on top', bot: 'Bundled into the subscription' },
  { label: 'Source code', paper: 'Open source', bot: 'Usually closed' },
  { label: 'Run it on your own servers', paper: 'Yes, for free', bot: 'Rarely offered' },
];

function ReceiptLine({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex items-baseline gap-2 font-mono text-[13px]">
      <span className={muted ? 'text-neutral-500' : 'text-neutral-800'}>{label}</span>
      <span aria-hidden className="mb-1 flex-1 border-b border-dotted border-neutral-300" />
      <span className={muted ? 'text-neutral-500' : 'font-semibold text-neutral-900'}>{value}</span>
    </div>
  );
}

export default function PricingPage() {
  return (
    <main className="text-sm text-neutral-800">
      {/* Hero + plans */}
      <section className={`${mktWide} pb-16 pt-14 sm:pt-20`}>
        <div className="mx-auto max-w-2xl text-center">
          <p className={mktKickerPill}>Pricing</p>
          <h1 className="font-sans text-balance text-3xl font-semibold leading-[1.2] tracking-tight text-neutral-900 sm:text-[2.5rem] sm:leading-[1.08]">
            One plan with{' '}
            <span className="relative mx-3 inline-block whitespace-nowrap">
              everything.
              <Sketch as="span" delayMs={700} className="pointer-events-none absolute -inset-x-3 -inset-y-1 sm:-inset-x-5 sm:-inset-y-3.5">
                <CircleScribble className="h-full w-full text-neutral-900" seed={611} />
              </Sketch>
            </span>
            <span className="mt-1 block text-neutral-500">Or run it yourself, free.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-pretty font-sans text-base leading-relaxed text-neutral-600">
            Paper is open source. Host it yourself for nothing, or let us host it for ${cloudPrice.monthly} a month. Either
            way, AI runs on your own OpenRouter key, so you pay OpenRouter directly and Paper adds nothing on top.
          </p>
        </div>
        <div className="mt-10">
          <PricingPlans />
        </div>
      </section>

      {/* Every feature, both plans */}
      <MotionSection>
        <div className={`${mktWide} pb-16`}>
          <div className={`${mktCard} mx-auto max-w-4xl p-7 sm:p-9`}>
            <div className="flex items-center gap-3">
              <DoodleIcon name="sparkle" className="h-8 w-8 text-neutral-900" />
              <h2 className="font-sans text-lg font-semibold text-neutral-900">Every feature, on both plans</h2>
            </div>
            <ul className="mt-6 grid gap-x-8 gap-y-3 sm:grid-cols-2">
              {everyFeature.map((f) => (
                <li key={f} className="flex gap-2.5 font-sans text-sm leading-snug text-neutral-700">
                  <span aria-hidden className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-neutral-900" />
                  {f}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </MotionSection>

      {/* Where the money goes */}
      <MotionSection>
        <div className={`${mktWide} grid items-center gap-10 py-16 md:grid-cols-2`}>
          <div>
            <p className={mktKickerPill}>Why it costs less</p>
            <h2 className={mktSectionTitle}>
              A flat fee for hosting.
              <span className="block text-neutral-500">AI at OpenRouter’s price.</span>
            </h2>
            <p className="mt-5 max-w-md font-sans text-base leading-relaxed text-neutral-600">
              Most note-takers bundle AI into one subscription price. Paper Cloud charges a flat fee for hosting, and your
              AI usage goes to OpenRouter at their price. Record a little, pay a little.
            </p>
          </div>
          <div className={`${mktCard} mx-auto w-full max-w-sm rotate-1 p-6`}>
            <p className="text-center font-mono text-xs uppercase tracking-[0.2em] text-neutral-500">Your month</p>
            <DoodleRule className="my-4 h-2 w-full text-neutral-300" seed={621} />
            <div className="space-y-3">
              <ReceiptLine label="Paper Cloud" value={`$${cloudPrice.monthly}.00`} />
              <ReceiptLine label="AI, paid to OpenRouter" value="what you use" muted />
              <ReceiptLine label="Paper’s cut of your AI" value="$0.00" />
            </div>
            <DoodleRule className="my-4 h-2 w-full text-neutral-300" seed={622} />
            <p className="text-center font-mono text-xs text-neutral-500">Per workspace. Cancel anytime.</p>
          </div>
        </div>
      </MotionSection>

      {/* Compare plans */}
      <MotionSection>
        <div className={`${mktWide} py-16`}>
          <div className="text-center">
            <p className={mktKickerPill}>Compare plans</p>
            <h2 className={mktSectionTitle}>Same Paper, two ways to run it.</h2>
          </div>
          <div className={`${mktCard} mx-auto mt-10 max-w-4xl overflow-x-auto`}>
            <table className="w-full min-w-[34rem] border-collapse text-left font-sans text-sm">
              <thead>
                <tr className="border-b border-neutral-200">
                  <th scope="col" className="p-4 font-medium text-neutral-500">
                    <span className="sr-only">Feature</span>
                  </th>
                  <th scope="col" className="p-4 font-semibold text-neutral-900">Self-hosted</th>
                  <th scope="col" className="p-4 font-semibold text-neutral-900">Paper Cloud</th>
                </tr>
              </thead>
              <tbody>
                {planRows.map((r) => (
                  <tr key={r.label} className="border-b border-neutral-100 last:border-0">
                    <th scope="row" className="p-4 font-normal text-neutral-600">{r.label}</th>
                    <td className="p-4 text-neutral-900">{r.self}</td>
                    <td className="p-4 text-neutral-900">{r.cloud}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </MotionSection>

      {/* Paper vs bots */}
      <MotionSection>
        <div className={`${mktWide} py-16`}>
          <div className="text-center">
            <p className={mktKickerPill}>Paper vs. a meeting bot</p>
            <h2 className={mktSectionTitle}>
              The same notes.
              <span className="block text-neutral-500">Without the extra guest.</span>
            </h2>
          </div>
          <div className={`${mktCard} mx-auto mt-10 max-w-4xl overflow-x-auto`}>
            <table className="w-full min-w-[34rem] border-collapse text-left font-sans text-sm">
              <thead>
                <tr className="border-b border-neutral-200">
                  <th scope="col" className="p-4">
                    <span className="sr-only">Question</span>
                  </th>
                  <th scope="col" className="p-4 font-semibold text-neutral-900">Paper</th>
                  <th scope="col" className="p-4 font-semibold text-neutral-500">Typical note-taker bot</th>
                </tr>
              </thead>
              <tbody>
                {botRows.map((r) => (
                  <tr key={r.label} className="border-b border-neutral-100 last:border-0">
                    <th scope="row" className="p-4 font-normal text-neutral-600">{r.label}</th>
                    <td className="p-4 font-medium text-neutral-900">{r.paper}</td>
                    <td className="p-4 text-neutral-500">{r.bot}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </MotionSection>

      {/* FAQ */}
      <MotionSection>
        <div className="mx-auto w-full min-w-0 max-w-3xl px-4 py-16 sm:px-6">
          <div className="text-center">
            <p className={mktKickerPill}>Pricing FAQ</p>
            <h2 className={mktSectionTitle}>Questions about paying</h2>
          </div>
          <div className="mt-8 space-y-3 md:mt-10 md:space-y-4">
            {pricingFaq.map((f) => (
              <details
                key={f.q}
                className="paper-faq group rounded-xl border border-neutral-200 bg-white px-4 py-1 open:border-neutral-400 open:pb-3"
              >
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 py-2 text-left [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 font-sans text-sm font-medium leading-snug text-neutral-900">{f.q}</span>
                  <svg
                    viewBox="0 0 24 24"
                    className="paper-faq-chevron mt-0.5 h-5 w-5 shrink-0 text-neutral-500 transition-transform duration-200"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </summary>
                <p className="mt-2 pb-1 font-sans text-sm leading-relaxed text-neutral-800">{f.a}</p>
              </details>
            ))}
          </div>
          <p className="mt-10 text-center font-sans text-sm text-neutral-600">
            Prefer to read the code first?{' '}
            <a className="font-medium text-neutral-900 underline underline-offset-4" href={githubRepoUrl}>
              Paper on GitHub
            </a>
          </p>
        </div>
      </MotionSection>
    </main>
  );
}
