import type { CSSProperties } from 'react';
import { auth } from '@/auth';
import Link from 'next/link';
import { IconChrome } from '@/components/marketing/icon-chrome';
import { LandingScroll } from '@/components/marketing/landing-scroll';
import { MobileMenu } from '@/components/marketing/mobile-menu';
import { chromeExtensionUrl, mktButton, mktWide } from '@/lib/marketing';

const navItem =
  'inline-flex min-h-11 items-center rounded-md px-2.5 font-sans text-sm md:min-h-0 md:py-1 text-neutral-700 transition hover:bg-neutral-100 hover:text-neutral-900';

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
      { label: 'Privacy & security', href: '/#privacy' },
      { label: 'FAQ', href: '/#faq' },
    ],
  },
  {
    title: 'Resources',
    links: [
      { label: 'Docs', href: '/docs' },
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
      <div className="min-h-dvh bg-white font-sans text-sm" style={groteskVars}>
        <header className="sticky top-0 z-50 w-full border-b border-neutral-200/70 bg-white/85 backdrop-blur supports-[backdrop-filter]:bg-white/70">
          <div className={`${mktWide} flex h-16 items-center justify-between gap-4`}>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center font-sans text-lg font-bold tracking-tight text-neutral-900 sm:text-xl"
              aria-label="Paper home"
            >
              Paper
            </Link>

            <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
              <Link className={navItem} href="/#features">
                Features
              </Link>
              <Link className={navItem} href="/#how-it-works">
                How it works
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
              <a className={`${mktButton} hidden sm:inline-flex`} href={chromeExtensionUrl} rel="noreferrer" target="_blank">
                <IconChrome className="h-4 w-4 shrink-0" />
                <span>Add to Chrome</span>
              </a>
              <MobileMenu />
            </div>
          </div>
        </header>

        {children}

        <footer className="border-t border-neutral-200 bg-white">
          <div className={`${mktWide} grid gap-10 py-14 sm:grid-cols-2 md:grid-cols-[2fr_1fr_1fr_1fr]`}>
            <div className="max-w-xs">
              <p className="font-sans text-lg font-bold tracking-tight text-neutral-900">Paper</p>
              <p className="mt-3 font-sans text-sm leading-relaxed text-neutral-600">
                Meeting notes from the Chrome tab you already use. Record Meet, Teams, and Zoom in the browser, then
                search, replay, and ask about every call.
              </p>
            </div>
            {footerColumns.map((col) => (
              <div key={col.title}>
                <p className="font-sans text-sm font-semibold text-neutral-900">{col.title}</p>
                <ul className="mt-3 space-y-2">
                  {col.links.map((l) => (
                    <li key={l.href}>
                      {l.href.endsWith('.txt') ? (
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
          <div className={`${mktWide} border-t border-neutral-100 py-6 font-sans text-xs text-neutral-500`}>
            © {new Date().getFullYear()} Paper. All rights reserved.
          </div>
        </footer>
      </div>
    </LandingScroll>
  );
}
