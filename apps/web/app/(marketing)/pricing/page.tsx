import type { Metadata } from 'next';
import { mktContainer, mktKickerPill, mktSerifTitle } from '@/lib/marketing';
import { siteName, siteUrl } from '@/lib/seo';

const title = `Pricing — ${siteName}`;

export const metadata: Metadata = {
  title,
  description: 'Paper pricing. Early access — details coming soon.',
  alternates: { canonical: new URL('/pricing', siteUrl) },
};

export default function PricingPage() {
  return (
    <div className="min-h-dvh bg-white text-sm text-neutral-800">
      <div className={`${mktContainer} py-20`}>
        <p className={mktKickerPill}>Billing</p>
        <h1 className={`${mktSerifTitle} text-2xl sm:text-3xl`}>Pricing</h1>
        <p className="mt-4 max-w-md font-sans text-sm text-neutral-600">
          {siteName} is open source and self-host first. A hosted tier and public pricing are not live yet; check
          back for updates.
        </p>
      </div>
    </div>
  );
}
