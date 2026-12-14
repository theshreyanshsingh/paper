'use client';

import Link from 'next/link';
import { useState } from 'react';
import { DoodleIcon, ScribbleUnderline } from '@/components/marketing/doodles';
import { mktButton, mktButtonBuy, mktCard, mktIconWiggle } from '@/lib/marketing';
import { cloudPrice, cloudYearlyPerMonth, cloudYearlySavingsPercent, selfHostingGuideUrl } from '@/lib/pricing';

type Interval = 'monthly' | 'yearly';

function Check() {
  return (
    <svg viewBox="0 0 20 20" className="mt-0.5 h-4 w-4 shrink-0 text-neutral-900" fill="none" stroke="currentColor" aria-hidden>
      <path d="M4 10.5 8 14.2 16.2 5.6" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Feature({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex gap-2.5 font-sans text-sm leading-snug text-neutral-700">
      <Check />
      <span>{children}</span>
    </li>
  );
}

/** Monthly / yearly switch and the two plan cards (self-hosted, Paper Cloud). */
export function PricingPlans() {
  const [interval, setInterval] = useState<Interval>('yearly');
  const yearly = interval === 'yearly';

  return (
    <div>
      <div className="flex flex-col items-center gap-2">
        {/* Top margin leaves room for the Save bubble above the switch. */}
        <div className="relative mt-6">
          <div
            role="radiogroup"
            aria-label="Billing period"
            className="inline-flex gap-0.5 rounded-md border border-neutral-300 bg-white p-0.5"
          >
            {(['monthly', 'yearly'] as const).map((v) => {
              const on = interval === v;
              return (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setInterval(v)}
                  className={`relative inline-flex items-center rounded px-2 py-1 font-sans text-sm font-medium transition ${
                    on ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:text-neutral-900'
                  }`}
                >
                  {v === 'monthly' ? 'Monthly' : 'Yearly'}
                  {v === 'yearly' ? (
                    // Speech bubble above the option, tail pointing down at it.
                    <span className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 -rotate-3 whitespace-nowrap rounded-md bg-neutral-900 px-1.5 py-0.5 text-[11px] font-semibold leading-4 text-white shadow-[2px_2px_0_0_rgba(23,23,23,0.18)]">
                      Save {cloudYearlySavingsPercent}%
                      <span aria-hidden className="absolute -bottom-1 left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 bg-neutral-900" />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
        <p className="font-sans text-xs text-neutral-500">
          Pay yearly and get{' '}
          <span className="relative inline-block font-semibold text-neutral-900">
            2 months free
            <ScribbleUnderline className="pointer-events-none absolute -bottom-1.5 left-0 h-2 w-full text-neutral-900" />
          </span>
          : ${cloudPrice.yearly} instead of ${cloudPrice.monthly * 12}.
        </p>
      </div>

      <div className="mx-auto mt-10 grid max-w-4xl gap-5 md:grid-cols-2">
        {/* Self-hosted */}
        <article className={`${mktCard} flex flex-col p-7 sm:p-8`}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-sans text-lg font-semibold text-neutral-900">Self-hosted</h2>
              <p className="mt-1 font-sans text-sm text-neutral-600">Run Paper on your own servers.</p>
            </div>
            <DoodleIcon name="folder" className={`${mktIconWiggle} h-10 w-10 shrink-0 text-neutral-900`} />
          </div>
          <p className="mt-6 flex items-baseline gap-2">
            <span className="relative inline-block font-sans text-[2.5rem] font-semibold tracking-tight text-neutral-900">
              Free
              <ScribbleUnderline className="scribble-in pointer-events-none absolute -bottom-2 left-0 h-3 w-full text-neutral-900" />
            </span>
          </p>
          <p className="mt-3 min-h-10 font-sans text-sm text-neutral-600">Forever. Open source under AGPL-3.0.</p>
          <a
            href={selfHostingGuideUrl}
            className={`${mktButton} mt-6 self-start`}
          >
            Read the self-hosting guide <span aria-hidden>→</span>
          </a>
          <ul className="mt-7 space-y-3">
            <Feature>Every Paper feature</Feature>
            <Feature>Your own Cloudflare, Postgres, and Redis</Feature>
            <Feature>Your own OpenRouter and Resend keys</Feature>
            <Feature>You install updates when you choose</Feature>
          </ul>
        </article>

        {/* Paper Cloud */}
        <article className={`${mktCard} relative flex flex-col border-neutral-900 p-7 sm:p-8`}>
          <span className="absolute -top-3 left-7 rounded-full border border-neutral-900 bg-white px-2.5 py-0.5 font-sans text-xs font-semibold text-neutral-900">
            Hosted for you
          </span>
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-sans text-lg font-semibold text-neutral-900">Paper Cloud</h2>
              <p className="mt-1 font-sans text-sm text-neutral-600">We run Paper. You bring your AI key.</p>
            </div>
            <DoodleIcon name="saved" className={`${mktIconWiggle} h-10 w-10 shrink-0 text-neutral-900`} />
          </div>
          <p className="mt-6 flex items-baseline gap-2" aria-live="polite">
            <span className="font-sans text-[2.5rem] font-semibold tracking-tight text-neutral-900">
              ${yearly ? cloudYearlyPerMonth : cloudPrice.monthly}
            </span>
            <span className="font-sans text-sm text-neutral-600">per workspace / month</span>
          </p>
          <p className="mt-3 min-h-10 font-sans text-sm text-neutral-600">
            {yearly ? (
              <>
                Billed ${cloudPrice.yearly} once a year.{' '}
                <span className="text-neutral-400 line-through">${cloudPrice.monthly * 12}</span>
              </>
            ) : (
              <>Billed monthly. Cancel anytime.</>
            )}
          </p>
          <Link
            href={`/billing?interval=${interval}`}
            className={`${mktButtonBuy} mt-6 self-start`}
          >
            Start with Paper Cloud <span aria-hidden>→</span>
          </Link>
          <ul className="mt-7 space-y-3">
            <Feature>Every Paper feature</Feature>
            <Feature>Hosted and kept up to date by us</Feature>
            <Feature>The Chrome extension from the Chrome Web Store</Feature>
            <Feature>AI on your own OpenRouter key, with nothing added on top</Feature>
          </ul>
        </article>
      </div>
    </div>
  );
}
