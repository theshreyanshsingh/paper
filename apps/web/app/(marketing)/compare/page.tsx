import type { Metadata } from 'next';
import Link from 'next/link';
import { competitors } from '@/lib/compare';
import { mktCard, mktKickerPill, mktWide } from '@/lib/marketing';
import { siteName, siteUrl } from '@/lib/seo';

const description =
  'How Paper compares with the meeting note-takers people most often look for alternatives to: how each records, what it costs, and who it suits.';

export const metadata: Metadata = {
  title: 'Compare',
  description,
  alternates: { canonical: new URL('/compare', siteUrl) },
  openGraph: { title: `Compare · ${siteName}`, description, url: new URL('/compare', siteUrl) },
};

export default function CompareIndexPage() {
  return (
    <main className="text-sm text-neutral-800">
      <section className={`${mktWide} pb-16 pt-14 sm:pt-20`}>
        <div className="mx-auto max-w-2xl text-center">
          <p className={mktKickerPill}>Compare</p>
          <h1 className="font-sans text-balance text-3xl font-semibold leading-[1.15] tracking-tight text-neutral-900 sm:text-[2.5rem]">
            Paper and the other note-takers
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-pretty font-sans text-base leading-relaxed text-neutral-600">
            Side-by-side facts from each product&apos;s own pages, with sources and the date we checked them.
          </p>
        </div>
        <div className="mx-auto mt-10 grid max-w-4xl gap-4 sm:grid-cols-2">
          {competitors.map((c) => (
            <Link key={c.slug} href={`/compare/${c.slug}`} className={`${mktCard} block p-6 transition hover:border-neutral-400`}>
              <h2 className="font-sans text-base font-semibold tracking-tight text-neutral-900">Paper vs {c.name}</h2>
              <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{c.summary}</p>
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
