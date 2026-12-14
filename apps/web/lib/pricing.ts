/**
 * Public pricing shown on the marketing site. Keep in step with the Stripe prices in
 * `docs/billing.md` (USD 12 monthly, USD 120 yearly, per workspace).
 */
export const cloudPrice = {
  monthly: 12,
  /** Billed once a year: two months free compared with paying monthly. */
  yearly: 120,
} as const;

/** What a yearly plan works out to per month, for display ("$10/mo"). */
export const cloudYearlyPerMonth = cloudPrice.yearly / 12;

/**
 * Yearly saving as a whole percent, rounded down so it never overstates
 * ($120 vs 12 × $12 = $144 → 16.67% → "16%").
 */
export const cloudYearlySavingsPercent = Math.floor((1 - cloudPrice.yearly / (cloudPrice.monthly * 12)) * 100);

export const githubRepoUrl = 'https://github.com/theshreyanshsingh/paper';
export const selfHostingGuideUrl = `${githubRepoUrl}/blob/main/docs/self-hosting.md`;

/** Every Paper feature, on both self-hosted and Paper Cloud. Each line is checked against the app. */
export const everyFeature = [
  'Records Google Meet, Microsoft Teams, and Zoom on the web from your Chrome tab',
  'No bot joins the call',
  'Saved on your computer as you record; uploads resume after a crash',
  'Full transcript and a summary with action items and key decisions',
  'Translate the summary and transcript',
  'Ask Paper questions about any call',
  'Team workspaces, and sharing a meeting by email',
  'A weekly recap email every Saturday',
] as const;

export const pricingFaq = [
  {
    q: 'Is Paper really free to self-host?',
    a: 'Yes. The full source code is on GitHub under the AGPL-3.0 license. You run it on your own Cloudflare, Postgres, and Redis, with your own OpenRouter and Resend keys. The license asks one thing in return: if you offer a modified Paper to other people over a network, you publish your changes.',
  },
  {
    q: 'Why does Paper Cloud use my own OpenRouter key?',
    a: 'Paper uses AI for transcripts, summaries, translation, and Ask Paper. With your own OpenRouter key, you pay OpenRouter directly for exactly what you use, and Paper adds nothing on top. That keeps the plan at $12 instead of pricing everyone for the heaviest user.',
  },
  {
    q: 'How much will the AI cost me?',
    a: 'It depends on how many hours you record and which models are used. Your OpenRouter account shows every request, and you can set a spending limit on the key you give Paper.',
  },
  {
    q: 'Is the price per person?',
    a: 'No. Paper Cloud is priced per workspace: one subscription covers everyone in that workspace.',
  },
  {
    q: 'Can I switch between monthly and yearly, or cancel?',
    a: 'Yes. Open Billing in your workspace settings to switch plans, update your card, or cancel. If you cancel, your plan stays active until the end of the period you have paid for. Payments are handled by Stripe.',
  },
  {
    q: 'What happens to my meetings if I stop paying?',
    a: 'Your existing meetings, transcripts, and summaries stay readable, and you can still delete them. Recording new meetings needs an active plan.',
  },
] as const;
