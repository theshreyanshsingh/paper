import type { Metadata } from 'next';
import Link from 'next/link';
import { mktContainer, mktSerifTitle } from '@/lib/marketing';
import { siteUrl } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'Blog',
  description:
    'Paper product updates on Chrome meeting capture, transcripts after processing, workspace features, and privacy-conscious capture.',
  alternates: { canonical: new URL('/blog', siteUrl) },
};

export default function BlogPage() {
  return (
    <div className={`${mktContainer} py-20 text-center text-sm`}>
      <h1 className={`${mktSerifTitle} text-xl sm:text-2xl`}>Blog</h1>
      <p className="mt-3 font-sans text-sm text-neutral-800">Updates coming soon.</p>
      <Link className="mt-8 inline-block text-sm text-neutral-800 underline-offset-4 hover:underline" href="/">
        ← Home
      </Link>
    </div>
  );
}
