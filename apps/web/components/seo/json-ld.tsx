import { softwareApplicationNode, webSiteNode } from '@/lib/seo';

const graph = {
  '@context': 'https://schema.org',
  '@graph': [webSiteNode, softwareApplicationNode],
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
