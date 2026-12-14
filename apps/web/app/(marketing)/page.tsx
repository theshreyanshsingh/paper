import type { Metadata } from 'next';
import { FaqSection } from '@/components/marketing/faq-section';
import { FeaturesBento } from '@/components/marketing/features-bento';
import { FeatureSpotlight } from '@/components/marketing/feature-spotlight';
import { FinalCtaSection } from '@/components/marketing/final-cta-section';
import { HeroSection } from '@/components/marketing/hero-section';
import { AssistantDoodle, WorkspaceDoodle } from '@/components/marketing/doodles';
import { StepsSection } from '@/components/marketing/steps-section';
import { UseCasesSection } from '@/components/marketing/use-cases-section';
import { CrewSection } from '@/components/marketing/crew-section';
import { PlatformsSection } from '@/components/marketing/platforms-section';
import { PrivacySection } from '@/components/marketing/privacy-section';
import { ProblemsSection } from '@/components/marketing/problems-section';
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
        <ProblemsSection />
        <FeatureSpotlight
          id="features"
          kicker="Ask Paper"
          title="Ask your meetings anything."
          subtitle="Answers come from the transcript."
          body="Ask for a recap, the next steps, or what was said about pricing. Paper answers from the call’s transcript and summary, and you can keep asking follow-up questions."
          points={['Recaps and action items on request', 'Attach any meeting to the chat', 'Follow-up questions in plain language']}
          align="right"
          graphic={<AssistantDoodle className="block h-auto w-full" />}
        />
        <CrewSection />
        <PlatformsSection />
        <FeatureSpotlight
          kicker="Workspaces"
          title="Every meeting, filed"
          subtitle="where your team can find it."
          body="Workspaces group calls by team, client, or project. Find a meeting by name, open its transcript, and share the recording with the people who need it."
          points={['A workspace per team or client', 'Find any meeting by name', 'Invite teammates and share recordings']}
          align="left"
          graphic={<WorkspaceDoodle className="block h-auto w-full" />}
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
