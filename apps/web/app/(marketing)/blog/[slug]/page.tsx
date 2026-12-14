import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { blogPosts, getBlogPost } from '@/lib/blog';
import { formatCheckedOn, getCompetitor } from '@/lib/compare';
import { chromeExtensionUrl, mktButton, mktButtonStrong, mktCard, mktKickerPill } from '@/lib/marketing';
import { siteName, siteUrl } from '@/lib/seo';

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return blogPosts.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const post = getBlogPost((await params).slug);
  if (!post) return {};
  const url = new URL(`/blog/${post.slug}`, siteUrl);
  return {
    title: post.title,
    description: post.description,
    alternates: { canonical: url },
    openGraph: {
      type: 'article',
      title: `${post.title} · ${siteName}`,
      description: post.description,
      url,
      publishedTime: post.date,
    },
  };
}

export default async function BlogPostPage({ params }: Props) {
  const post = getBlogPost((await params).slug);
  if (!post) notFound();
  const related = (post.related ?? []).map(getCompetitor).filter((c) => c !== undefined);

  return (
    <main className="mx-auto w-full min-w-0 max-w-2xl px-4 pb-20 pt-14 text-sm text-neutral-800 sm:px-6 sm:pt-20">
      <p className={mktKickerPill}>
        <Link href="/blog" className="hover:text-neutral-900">
          Blog
        </Link>
      </p>
      <h1 className="font-sans text-balance text-3xl font-semibold leading-[1.15] tracking-tight text-neutral-900 sm:text-[2.25rem]">
        {post.title}
      </h1>
      <p className="mt-4 font-sans text-xs text-neutral-500">
        <time dateTime={post.date}>{formatCheckedOn(post.date)}</time> · {post.readMinutes} min read
      </p>

      <article className="mt-8 space-y-5 font-sans text-base leading-relaxed text-neutral-700">
        {post.body.map((b, i) => {
          switch (b.kind) {
            case 'h2':
              return (
                <h2 key={i} className="pt-4 font-sans text-xl font-semibold tracking-tight text-neutral-900">
                  {b.text}
                </h2>
              );
            case 'list':
              return (
                <ul key={i} className="space-y-2 pl-1">
                  {b.items.map((it) => (
                    <li key={it} className="flex gap-2.5">
                      <span aria-hidden className="mt-[0.7em] h-1 w-1 shrink-0 rounded-full bg-neutral-500" />
                      <span>{it}</span>
                    </li>
                  ))}
                </ul>
              );
            case 'note':
              return (
                <p key={i} className="rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-600">
                  {b.text}
                </p>
              );
            default:
              return <p key={i}>{b.text}</p>;
          }
        })}
      </article>

      {post.sources?.length ? (
        <div className="mt-12 border-t border-neutral-200 pt-6">
          <h2 className="font-sans text-xs font-semibold text-neutral-700">Sources</h2>
          <p className="mt-1 font-sans text-xs leading-relaxed text-neutral-500">
            Facts about other products come from their own pages, checked on {formatCheckedOn(post.date)}. Prices and
            features change. Product names are trademarks of their owners; Paper is not affiliated with them.
          </p>
          <ul className="mt-3 space-y-1">
            {post.sources.map((s) => (
              <li key={s.url} className="font-sans text-xs text-neutral-500">
                <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2 hover:text-neutral-800">
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {related.length ? (
        <div className="mt-12">
          <h2 className="font-sans text-sm font-semibold text-neutral-900">Side-by-side comparisons</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {related.map((c) => (
              <Link key={c.slug} href={`/compare/${c.slug}`} className={mktButton}>
                Paper vs {c.name}
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      <div className={`${mktCard} mt-12 p-6 text-center`}>
        <h2 className="font-sans text-lg font-semibold tracking-tight text-neutral-900">Meeting notes without a bot</h2>
        <p className="mt-2 font-sans text-sm text-neutral-600">
          Paper records Meet, Teams and Zoom from your Chrome tab. Open source, priced per workspace.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <a href={chromeExtensionUrl} className={mktButtonStrong} target="_blank" rel="noopener noreferrer">
            Add Paper to Chrome
          </a>
          <Link href="/pricing" className={mktButton}>
            See pricing
          </Link>
        </div>
      </div>
    </main>
  );
}
