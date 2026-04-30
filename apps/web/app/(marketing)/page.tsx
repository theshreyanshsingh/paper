import type { Metadata } from 'next';
import { FaqSection } from '@/components/marketing/faq-section';
import { FeaturesBento } from '@/components/marketing/features-bento';
import { FeatureSpotlight } from '@/components/marketing/feature-spotlight';
import { FinalCtaSection } from '@/components/marketing/final-cta-section';
import { HeroSection } from '@/components/marketing/hero-section';
import { StepsSection } from '@/components/marketing/steps-section';
import { UseCasesSection } from '@/components/marketing/use-cases-section';
import { DifferentiationSection } from '@/components/marketing/differentiation-section';
import { HomeJsonLd } from '@/components/seo/json-ld';
import { homeTitle, siteDescription, siteName, siteUrl } from '@/lib/seo';

/** Landing zig-zag feature screenshots (`public/marketing/landing-features`). */
const landingFeatureImg = {
  recording: '/marketing/landing-features/1.png',
  workspaces: '/marketing/landing-features/2.png',
  assistant: '/marketing/landing-features/3.png',
} as const;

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
        <UseCasesSection />
        <StepsSection />
        <FeaturesBento />
        <FeatureSpotlight
          kicker="Recording & transcript"
          title="Capture the call, revisit it on your terms."
          body="Paper listens through your Chrome tab while Meet, Teams, or Zoom runs in the browser. When processing finishes you open Paper for playback and a searchable transcript. Paper does not paint rolling captions inside the video tab during the live call."
          align="left"
          imageSrc={landingFeatureImg.recording}
          imageAlt="Paper recording and transcript view in the product"
          imagePriority
        />
        <FeatureSpotlight
          kicker="Workspaces"
          title="Your team’s context, kept together."
          body="Every meeting sits in a workspace so notes, search, and the assistant stay tied to the right people and projects, not a giant, mixed folder of random calls."
          align="right"
          imageSrc={landingFeatureImg.workspaces}
          imageAlt="Paper workspace organizing meetings and context"
          imageRaise
        />
        <FeatureSpotlight
          kicker="Assistant"
          title="Ask in plain English, grounded in your transcript."
          body="After processing finishes, ask for a recap, action items, or clarifying questions. Paper reads what was captured so replies stay tied to what people actually said instead of generic filler."
          align="left"
          imageSrc={landingFeatureImg.assistant}
          imageAlt="Paper assistant answering from meeting transcript"
          imageRaise
        />
        <DifferentiationSection />
        <FaqSection />
        <FinalCtaSection />
      </main>
    </>
  );
}
