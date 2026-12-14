import type { DoodleIconName } from '@/components/marketing/doodles';
import { cloudPrice, cloudYearlyPerMonth } from '@/lib/pricing';

/**
 * "Paper vs X" pages and the competitor facts the blog quotes. Every fact about another product
 * comes from that product's own public pages (or reputable press for news items) and carries the
 * date it was checked; each page lists its sources. Paper's column only states what Paper ships.
 */

export type CompareRowKey =
  | 'records'
  | 'platforms'
  | 'price'
  | 'model'
  | 'free'
  | 'openSource'
  | 'ai';

export const compareRowLabels: Record<CompareRowKey, string> = {
  records: 'How it records',
  platforms: 'Where it works',
  price: 'Cheapest paid plan',
  model: 'How you pay',
  free: 'Free option',
  openSource: 'Open source / self-host',
  ai: 'AI costs',
};

/** Paper's side of every comparison table: only what Paper ships today. */
export const paperRow: Record<CompareRowKey, string> = {
  records: 'From your own Chrome tab. No bot joins the call.',
  platforms: 'Google Meet, Microsoft Teams and Zoom in Chrome',
  price: `$${cloudPrice.monthly} per workspace a month ($${cloudYearlyPerMonth}/month billed yearly)`,
  model: 'Per workspace: one price for the whole team',
  free: 'Self-host it free, with every feature',
  openSource: 'Yes: AGPL-3.0, and you can run it yourself',
  ai: "Your own OpenRouter key, at OpenRouter's price. Paper adds nothing on top.",
};

export type Source = { label: string; url: string };

export type Competitor = {
  slug: string;
  name: string;
  /** ISO date the facts below were last checked against the sources. */
  checkedOn: string;
  /** One neutral sentence on what the product is. */
  summary: string;
  /** Their side of the table, same keys as {@link paperRow}. */
  row: Record<CompareRowKey, string>;
  /** Paper advantages that are true against this product specifically. */
  advantages: { icon: DoodleIconName; title: string; body: string }[];
  /** Where this product is the better choice: kept honest so the page is believable. */
  theyFit: string[];
  sources: Source[];
};

export const competitors: Competitor[] = [];

export function getCompetitor(slug: string): Competitor | undefined {
  return competitors.find((c) => c.slug === slug);
}

/** "December 14, 2026" from an ISO date, without timezone drift. */
export function formatCheckedOn(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}
