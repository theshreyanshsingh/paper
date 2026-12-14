import type { CSSProperties } from 'react';
import { auth } from '@/auth';
import Link from 'next/link';
import { DoodleIcon, DoodleRule } from '@/components/marketing/doodles';
import { LandingScroll } from '@/components/marketing/landing-scroll';
import { MobileMenu } from '@/components/marketing/mobile-menu';
import { mktPaperBg, mktWide } from '@/lib/marketing';

const navItem =
  'inline-flex min-h-11 items-center rounded-md px-2.5 font-sans text-sm text-neutral-600 underline-offset-[6px] transition hover:text-neutral-900 hover:underline md:min-h-0 md:py-1';

/** Marketing pages render in Space Grotesk: remap the sans/serif stacks for everything below. */
const groteskVars = {
  '--font-sans': 'var(--font-grotesk)',
  '--font-serif': 'var(--font-grotesk)',
} as CSSProperties;

const footerColumns = [
  {
    title: 'Product',
    links: [
      { label: 'Features', href: '/#features' },
      { label: 'How it works', href: '/#how-it-works' },
      { label: 'Pricing', href: '/pricing' },
      { label: 'Privacy & security', href: '/#privacy' },
      { label: 'FAQ', href: '/#faq' },
    ],
  },
  {
    title: 'Resources',
    links: [
      { label: 'Docs', href: '/docs' },
      { label: 'GitHub', href: 'https://github.com/theshreyanshsingh/paper' },
      { label: 'Blog', href: '/blog' },
      { label: 'llms.txt', href: '/llms.txt' },
    ],
  },
  {
    title: 'Legal',
    links: [{ label: 'Privacy policy', href: '/privacy' }],
  },
] as const;

export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  const email = session?.user?.email?.trim() ?? '';
  const signedIn = Boolean(session?.user?.id);

  return (
    <LandingScroll>
      <div className={`min-h-dvh ${mktPaperBg} font-sans text-sm text-neutral-900`} style={groteskVars}>
        {/* Sketch animations hide ink until script draws it; without script, show it all. */}
        <noscript>
          <style>{`[data-sketch] svg *, [data-sketch] .sketch-fade { opacity: 1 !important; animation: none !important; } [data-sketch] .sketch-strike { background-size: 100% 0.7em !important; }`}</style>
        </noscript>
        {/* Same paper color as the page, no border: the header sits seamlessly on top of the content. */}
        <header className={`sticky top-0 z-50 w-full ${mktPaperBg}`}>
          <div className={`${mktWide} flex h-16 items-center justify-between gap-4`}>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center gap-2 font-sans text-lg font-bold tracking-tight text-neutral-900 sm:text-xl"
              aria-label="Paper home"
            >
              <DoodleIcon name="transcript" className="h-7 w-7" />
              Paper
            </Link>

            <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
              <Link className={navItem} href="/#features">
                Features
              </Link>
              <Link className={navItem} href="/#how-it-works">
                How it works
              </Link>
              <Link className={navItem} href="/pricing">
                Pricing
              </Link>
              <Link className={navItem} href="/#privacy">
                Privacy
              </Link>
              <Link className={navItem} href="/#faq">
                FAQ
              </Link>
            </nav>

            <div className="flex items-center gap-2">
              {signedIn ? (
                <Link className={navItem} href="/dashboard" title={email || undefined}>
                  Dashboard
                </Link>
              ) : (
                <Link className={navItem} href="/login">
                  Log in
                </Link>
              )}
              <MobileMenu />
            </div>
          </div>
        </header>

        {children}

        <footer>
          <div className={mktWide}>
            <DoodleRule className="h-2.5 w-full text-neutral-300" />
          </div>
          <div className={`${mktWide} grid gap-10 py-14 sm:grid-cols-2 md:grid-cols-[2fr_1fr_1fr_1fr]`}>
            <div className="max-w-xs">
              <p className="inline-flex items-center gap-2 font-sans text-lg font-bold tracking-tight text-neutral-900">
                <DoodleIcon name="transcript" className="h-6 w-6" />
                Paper
              </p>
              <p className="mt-3 font-sans text-sm leading-relaxed text-neutral-600">
                Meeting notes from the Chrome tab you already use. Paper records Google Meet, Microsoft Teams, and Zoom
                calls in the browser, then writes the transcript and summary for you.
              </p>
            </div>
            {footerColumns.map((col) => (
              <div key={col.title}>
                <p className="font-sans text-sm font-semibold text-neutral-900">{col.title}</p>
                <ul className="mt-3 space-y-2">
                  {col.links.map((l) => (
                    <li key={l.href}>
                      {l.href.endsWith('.txt') || l.href.startsWith('https://') ? (
                        <a className="font-sans text-sm text-neutral-600 transition hover:text-neutral-900" href={l.href}>
                          {l.label}
                        </a>
                      ) : (
                        <Link className="font-sans text-sm text-neutral-600 transition hover:text-neutral-900" href={l.href}>
                          {l.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className={`${mktWide} py-6 font-sans text-xs text-neutral-500`}>
            © {new Date().getFullYear()} Paper. All rights reserved.
          </div>
        </footer>
      </div>
    </LandingScroll>
  );
}
