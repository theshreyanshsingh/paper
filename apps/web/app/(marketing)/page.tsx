import type { Metadata } from 'next';
import { FaqSection } from '@/components/marketing/faq-section';
import { FeaturesBento } from '@/components/marketing/features-bento';
import { FeatureSpotlight } from '@/components/marketing/feature-spotlight';
import { FinalCtaSection } from '@/components/marketing/final-cta-section';
import { HeroSection } from '@/components/marketing/hero-section';
import { OpenSourceTriad } from '@/components/marketing/open-source-triad';
import { StepsSection } from '@/components/marketing/steps-section';
import { TestimonialsSection } from '@/components/marketing/testimonials-section';
import { UnderTheHood } from '@/components/marketing/under-the-hood';
import { DifferentiationSection } from '@/components/marketing/differentiation-section';
import { HomeJsonLd } from '@/components/seo/json-ld';
import { homeTitle, siteDescription, siteName, siteUrl } from '@/lib/seo';

const keywords = [
  'meeting copilot',
  'open source meetings',
  'self-hosted transcript',
  'Google Meet',
  'Microsoft Teams',
  'Zoom web',
  'browser meeting capture',
  'workspace AI',
  'D1',
  'Cloudflare D1',
  'Apache-2.0',
];

const canonical = new URL('/', siteUrl);

export const metadata: Metadata = {
  title: { absolute: homeTitle },
  description: siteDescription,
  alternates: { canonical },
  openGraph: {
    title: homeTitle,
    description: siteDescription,
    type: 'website',
    siteName,
    url: siteUrl,
    locale: 'en_US',
  },
  twitter: { card: 'summary', title: homeTitle, description: siteDescription },
  keywords,
  category: 'technology',
  authors: [{ name: 'Paper', url: siteUrl }],
  creator: 'Paper',
  publisher: siteName,
  formatDetection: { email: false, address: false, telephone: false },
};

export default function MarketingPage() {
  return (
    <>
      <HomeJsonLd />
      <main>
        <HeroSection />
        <TestimonialsSection />
        <StepsSection />
        <FeaturesBento />
        <FeatureSpotlight
          kicker="Live transcript"
          title="Capture the call, not the chaos."
          body="Browser-based capture for Meet, Teams, and Zoom web with a Chrome extension. Transcript streams over SSE; the agent reads the same truth as you."
          align="left"
        />
        <FeatureSpotlight
          kicker="Workspaces"
          title="Built for teams from day one."
          body="Organizations and workspaces scope every meeting and vector row. Solo users get a personal workspace without a second data model."
          align="right"
        />
        <FeatureSpotlight
          kicker="Agent"
          title="Smart from the first question."
          body="Bootstrap with meeting metadata, a live tail, and RAG over Postgres+pgvector and D1—so mid-meeting questions stay grounded when users barge in."
          align="left"
        />
        <OpenSourceTriad />
        <UnderTheHood />
        <DifferentiationSection />
        <FaqSection />
        <FinalCtaSection />
      </main>
    </>
  );
}
