import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DoodleIcon } from '@/components/marketing/doodles';
import { MotionSection } from '@/components/marketing/motion-section';
import {
  compareRowLabels,
  competitors,
  formatCheckedOn,
  getCompetitor,
  paperRow,
  type CompareRowKey,
} from '@/lib/compare';
import { chromeExtensionUrl, mktButton, mktButtonStrong, mktCard, mktKickerPill, mktSectionTitle, mktWide } from '@/lib/marketing';
import { cloudPrice } from '@/lib/pricing';
import { siteName, siteUrl } from '@/lib/seo';

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return competitors.map((c) => ({ slug: c.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const c = getCompetitor((await params).slug);
  if (!c) return {};
  const title = `Paper vs ${c.name}`;
  const description = `${title}: how each records, what it costs and who it suits. Paper is an open-source ${c.name} alternative, priced per workspace.`;
  const url = new URL(`/compare/${c.slug}`, siteUrl);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title: `${title} · ${siteName}`, description, url },
  };
}

const rowOrder: CompareRowKey[] = ['records', 'platforms', 'price', 'model', 'free', 'openSource', 'ai'];

export default async function ComparePage({ params }: Props) {
  const c = getCompetitor((await params).slug);
  if (!c) notFound();

  return (
    <main className="text-sm text-neutral-800">
      <section className={`${mktWide} pb-12 pt-14 sm:pt-20`}>
        <div className="mx-auto max-w-2xl text-center">
          <p className={mktKickerPill}>Compare</p>
          <h1 className="font-sans text-balance text-3xl font-semibold leading-[1.15] tracking-tight text-neutral-900 sm:text-[2.5rem]">
            Paper vs {c.name}
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-pretty font-sans text-base leading-relaxed text-neutral-600">{c.summary}</p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
            <a href={chromeExtensionUrl} className={mktButtonStrong} target="_blank" rel="noopener noreferrer">
              Add Paper to Chrome
            </a>
            <Link href="/pricing" className={mktButton}>
              See pricing
            </Link>
          </div>
        </div>
      </section>

      <MotionSection>
        <div className={`${mktWide} pb-16`}>
          {/* Phones: one card per question, both answers stacked. */}
          <dl className={`${mktCard} mx-auto max-w-4xl divide-y divide-neutral-100 sm:hidden`}>
            {rowOrder.map((key) => (
              <div key={key} className="p-4">
                <dt className="font-sans text-xs font-medium text-neutral-500">{compareRowLabels[key]}</dt>
                <dd className="mt-2 font-sans text-sm">
                  <span className="block font-semibold text-neutral-900">Paper</span>
                  <span className="block font-medium text-neutral-900">{paperRow[key]}</span>
                  <span className="mt-2 block font-semibold text-neutral-500">{c.name}</span>
                  <span className="block text-neutral-600">{c.row[key]}</span>
                </dd>
              </div>
            ))}
          </dl>
          <div className={`${mktCard} mx-auto hidden max-w-4xl overflow-x-auto sm:block`}>
            <table className="w-full min-w-[36rem] border-collapse text-left font-sans text-sm">
              <thead>
                <tr className="border-b border-neutral-200">
                  <th scope="col" className="w-[24%] p-4">
                    <span className="sr-only">Question</span>
                  </th>
                  <th scope="col" className="p-4 font-semibold text-neutral-900">Paper</th>
                  <th scope="col" className="p-4 font-semibold text-neutral-500">{c.name}</th>
                </tr>
              </thead>
              <tbody>
                {rowOrder.map((key) => (
                  <tr key={key} className="border-b border-neutral-100 align-top last:border-0">
                    <th scope="row" className="p-4 font-normal text-neutral-600">{compareRowLabels[key]}</th>
                    <td className="p-4 font-medium text-neutral-900">{paperRow[key]}</td>
                    <td className="p-4 text-neutral-600">{c.row[key]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </MotionSection>

      <MotionSection>
        <div className={`${mktWide} py-12`}>
          <div className="text-center">
            <p className={mktKickerPill}>Why teams pick Paper</p>
            <h2 className={mktSectionTitle}>What you get with Paper</h2>
          </div>
          <div className="mx-auto mt-10 grid max-w-4xl gap-4 sm:grid-cols-2">
            {c.advantages.map((a) => (
              <div key={a.title} className={`${mktCard} p-6`}>
                <DoodleIcon name={a.icon} className="h-9 w-9 text-neutral-900" />
                <h3 className="mt-4 font-sans text-base font-semibold tracking-tight text-neutral-900">{a.title}</h3>
                <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{a.body}</p>
              </div>
            ))}
          </div>
        </div>
      </MotionSection>

      <MotionSection>
        <div className="mx-auto w-full min-w-0 max-w-3xl px-4 py-12 sm:px-6">
          <div className={`${mktCard} p-6 sm:p-8`}>
            <h2 className="font-sans text-lg font-semibold tracking-tight text-neutral-900">When {c.name} is the better fit</h2>
            <ul className="mt-4 space-y-2">
              {c.theyFit.map((t) => (
                <li key={t} className="flex gap-2 font-sans text-sm leading-relaxed text-neutral-600">
                  <span aria-hidden className="mt-2 h-1 w-1 shrink-0 rounded-full bg-neutral-400" />
                  {t}
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-10 text-center">
            <h2 className="font-sans text-lg font-semibold tracking-tight text-neutral-900">Try Paper on your next call</h2>
            <p className="mt-2 font-sans text-sm text-neutral-600">
              Self-host it free, or use Paper Cloud for ${cloudPrice.monthly} a workspace a month with your own OpenRouter key.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <a href={chromeExtensionUrl} className={mktButtonStrong} target="_blank" rel="noopener noreferrer">
                Add Paper to Chrome
              </a>
              <Link href="/compare" className={mktButton}>
                Other comparisons
              </Link>
            </div>
          </div>

          <div className="mt-12 border-t border-neutral-200 pt-6">
            <p className="font-sans text-xs leading-relaxed text-neutral-500">
              Facts about {c.name} were checked on {formatCheckedOn(c.checkedOn)} against the pages below. Prices and
              features change, so check {c.name}&apos;s site for the latest. {c.name} is a trademark of its owner; Paper
              is not affiliated with it.
            </p>
            <ul className="mt-3 space-y-1">
              {c.sources.map((s) => (
                <li key={s.url} className="font-sans text-xs text-neutral-500">
                  <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2 hover:text-neutral-800">
                    {s.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </MotionSection>
    </main>
  );
}
