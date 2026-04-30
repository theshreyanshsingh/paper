import { homeFaqEntries } from '@/lib/home-faq';
import { softwareApplicationNode, webSiteNode } from '@/lib/seo';

const faqPageNode = {
  '@type': 'FAQPage' as const,
  mainEntity: homeFaqEntries.map((e) => ({
    '@type': 'Question' as const,
    name: e.q,
    acceptedAnswer: {
      '@type': 'Answer' as const,
      text: e.a,
    },
  })),
};

const graph = {
  '@context': 'https://schema.org',
  '@graph': [webSiteNode, softwareApplicationNode, faqPageNode],
} as const;

/**
 * Injects SoftwareApplication + WebSite JSON-LD. Safe in Server Components; one script per page that needs it.
 */
export function HomeJsonLd() {
  return (
    <script
      type="application/ld+json"
      // JSON-LD: static payload from @/lib/seo
      dangerouslySetInnerHTML={{ __html: JSON.stringify(graph) }}
    />
  );
}
