import { auth } from '@/auth';
import Link from 'next/link';
import { LandingScroll } from '@/components/marketing/landing-scroll';
import { mktContainer } from '@/lib/marketing';

const itemBase =
  'inline-flex max-w-full items-center justify-center gap-1 rounded-md px-2 py-1 text-sm text-neutral-800 transition hover:bg-neutral-100 sm:gap-1.5';

const item = `${itemBase} font-sans`;
/* Wordmark only (no icon); larger than side nav for hierarchy */
const itemBrand =
  'inline-flex max-w-full items-center justify-center rounded-md px-2 py-1 font-serif text-sm font-semibold tracking-tight text-neutral-900 transition hover:bg-neutral-100 sm:text-lg md:text-xl';

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return <MarketingLayoutInner>{children}</MarketingLayoutInner>;
}

async function MarketingLayoutInner({ children }: { children: React.ReactNode }) {
  const session = await auth();
  const email = session?.user?.email?.trim() ?? '';
  const initial = email ? email[0]!.toUpperCase() : '?';

  return (
    <LandingScroll>
      <div className="min-h-dvh bg-white text-sm">
        <header className="sticky top-0 z-50 w-full pt-4">
          <div className={mktContainer}>
            <div className="w-full rounded-2xl border border-neutral-200 bg-white px-3 py-2 sm:px-3 md:rounded-full md:px-2 md:py-2">
              <div className="grid w-full grid-cols-1 gap-3 md:grid-cols-3 md:items-center md:gap-2">
                <nav className="order-2 flex min-w-0 flex-wrap items-center justify-center gap-1.5 font-sans md:order-1 md:justify-start">
                  <a className={item} href="/llms.txt" rel="noreferrer">
                    llms.txt
                  </a>
                  <Link className={item} href="/privacy">
                    Privacy
                  </Link>
                  {/* <Link className={item} href="/pricing">
                    Pricing
                  </Link> */}
                </nav>

                <div className="order-1 flex justify-center py-0.5 md:order-2 md:py-0">
                  <Link href="/" className={itemBrand} aria-label="Paper home">
                    Paper
                  </Link>
                </div>

                <div className="order-3 flex min-w-0 flex-wrap items-center justify-center gap-2 font-sans md:justify-end">
                  {session?.user?.id ? (
                    <Link
                      className={`${item} min-w-8 justify-center font-semibold text-neutral-900`}
                      href="/dashboard"
                      aria-label={`Open dashboard for ${email}`}
                      title={email}
                    >
                      {initial}
                    </Link>
                  ) : (
                    <Link className={item} href="/login">
                      Login
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </div>
        </header>
        {children}
        <footer className="py-16 text-center font-sans text-sm text-neutral-600">
          <div className={mktContainer}>
            <p>
              Paper captures Meet, Teams, and Zoom in Chrome so you can focus on the conversation,
              not the scramble after.
            </p>
          </div>
        </footer>
      </div>
    </LandingScroll>
  );
}
