import type { Metadata } from 'next';
import { FaqSection } from '@/components/marketing/faq-section';
import { FeaturesBento } from '@/components/marketing/features-bento';
import { FeatureSpotlight } from '@/components/marketing/feature-spotlight';
import { FinalCtaSection } from '@/components/marketing/final-cta-section';
import { HeroSection } from '@/components/marketing/hero-section';
import { AssistantGraphic, WorkspaceGraphic } from '@/components/marketing/illustrations';
import { StepsSection } from '@/components/marketing/steps-section';
import { UseCasesSection } from '@/components/marketing/use-cases-section';
import { CrewSection } from '@/components/marketing/crew-section';
import { PlatformsSection } from '@/components/marketing/platforms-section';
import { PrivacySection } from '@/components/marketing/privacy-section';
import { HomeJsonLd } from '@/components/seo/json-ld';
import { homeTitle, siteDescription, siteName, siteUrl } from '@/lib/seo';

const keywords = [
  'Chrome extension meetings',
  'Google Meet transcription Chrome',
  'Microsoft Teams browser recording',
  'Zoom browser meeting notes',
  'meeting notes without bot joining',
  'browser tab meeting capture',
  'AI meeting notes transcript',
  'post-call transcript search',
  'meeting assistant grounded in transcript',
  'recording transcript workspace',
  'no dial-in bot meeting notes',
  'meetings Chrome extension privacy',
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
        <FeatureSpotlight
          id="features"
          kicker="Assistant"
          title="Ask anything about a meeting."
          subtitle="Answers come from the transcript."
          body="Ask for a recap, action items, or who said what. Paper answers from what was actually said in the call, so replies trace back to the transcript instead of generic filler."
          points={['Recaps and action items on demand', 'Follow-up questions in plain English', 'Translate transcripts and summaries']}
          align="right"
          graphic={<AssistantGraphic className="block h-auto w-full" />}
        />
        <CrewSection />
        <PlatformsSection />
        <FeatureSpotlight
          kicker="Workspaces"
          title="Your team’s meetings,"
          subtitle="organized in one place."
          body="Every meeting lives in a workspace, so search, history, and the assistant stay tied to the right people and projects instead of one giant folder of random calls."
          points={['Separate workspaces per team or client', 'Search across every past meeting', 'Invite teammates to share context']}
          align="left"
          graphic={<WorkspaceGraphic className="block h-auto w-full" />}
        />
        <StepsSection />
        <UseCasesSection />
        <FeaturesBento />
        <PrivacySection />
        <FinalCtaSection />
        <FaqSection />
      </main>
    </>
  );
}
