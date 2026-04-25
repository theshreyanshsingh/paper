import type { Metadata } from 'next';
import Link from 'next/link';
import { mktContainer, mktSerifTitle } from '@/lib/marketing';
import { siteUrl } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'Documentation',
  description:
    'Self-hosting, Docker, and API documentation for Paper — the open-source meeting control plane, transcripts, and workspace copilots.',
  alternates: { canonical: new URL('/docs', siteUrl) },
};

export default function DocsPage() {
  return (
    <div className={`${mktContainer} bg-white py-20 text-sm`}>
      <h1 className={`${mktSerifTitle} text-2xl sm:text-3xl`}>Docs</h1>
      <p className="mt-2 font-sans text-sm text-neutral-800">Documentation will live in /docs in-repo (MkDocs or similar). Start here:</p>
      <ul className="mt-6 list-disc pl-5 font-sans text-sm text-neutral-800">
        <li>
          <code className="text-neutral-900">docs/self-hosting.md</code>
        </li>
        <li>
          <code className="text-neutral-900">docs/docker.md</code>
        </li>
        <li>
          <code className="text-neutral-900">docs/api/streaming.md</code>
        </li>
      </ul>
      <p className="mt-6">
        <Link className="text-neutral-800 underline-offset-4 hover:underline" href="/">
          ← Home
        </Link>
      </p>
    </div>
  );
}
