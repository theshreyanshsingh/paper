import type { Metadata } from 'next';
import Link from 'next/link';
import { blogPosts } from '@/lib/blog';
import { formatCheckedOn } from '@/lib/compare';
import { mktCard, mktKickerPill } from '@/lib/marketing';
import { siteName, siteUrl } from '@/lib/seo';

const description =
  'Guides on meeting notes without a bot, choosing a note-taker, and what meeting AI really costs.';

export const metadata: Metadata = {
  title: 'Blog',
  description,
  alternates: { canonical: new URL('/blog', siteUrl) },
  openGraph: { title: `Blog · ${siteName}`, description, url: new URL('/blog', siteUrl) },
};

export default function BlogPage() {
  const posts = [...blogPosts].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <main className="mx-auto w-full min-w-0 max-w-3xl px-4 pb-20 pt-14 text-sm text-neutral-800 sm:px-6 sm:pt-20">
      <div className="text-center">
        <p className={mktKickerPill}>Blog</p>
        <h1 className="font-sans text-balance text-3xl font-semibold leading-[1.15] tracking-tight text-neutral-900 sm:text-[2.5rem]">
          Notes on meeting notes
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-pretty font-sans text-base leading-relaxed text-neutral-600">{description}</p>
      </div>
      <ul className="mt-10 space-y-4">
        {posts.map((p) => (
          <li key={p.slug}>
            <Link href={`/blog/${p.slug}`} className={`${mktCard} block p-6 transition hover:border-neutral-400`}>
              <p className="font-sans text-xs text-neutral-500">
                {formatCheckedOn(p.date)} · {p.readMinutes} min read
              </p>
              <h2 className="mt-2 font-sans text-lg font-semibold leading-snug tracking-tight text-neutral-900">{p.title}</h2>
              <p className="mt-2 font-sans text-sm leading-relaxed text-neutral-600">{p.description}</p>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
