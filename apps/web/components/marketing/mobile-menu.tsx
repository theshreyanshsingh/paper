'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { IconChrome } from '@/components/marketing/icon-chrome';
import { chromeExtensionUrl, mktButton } from '@/lib/marketing';

const links = [
  { label: 'Features', href: '/#features' },
  { label: 'How it works', href: '/#how-it-works' },
  { label: 'Privacy', href: '/#privacy' },
  { label: 'FAQ', href: '/#faq' },
] as const;

/** Small-screen navigation for the marketing header (the inline nav is hidden below `md`). */
export function MobileMenu() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="md:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="paper-mobile-menu"
        aria-label={open ? 'Close menu' : 'Open menu'}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-11 w-11 items-center justify-center rounded-md text-neutral-800 transition hover:bg-neutral-100"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          {open ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
      </button>
      {open ? (
        <div
          id="paper-mobile-menu"
          className="absolute inset-x-0 top-16 border-b border-neutral-200 bg-white px-4 pb-5 pt-2"
        >
          <nav aria-label="Mobile" className="flex flex-col">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                onClick={() => setOpen(false)}
                className="flex min-h-11 items-center rounded-md px-2 font-sans text-base text-neutral-800 transition hover:bg-neutral-100"
              >
                {l.label}
              </Link>
            ))}
          </nav>
          <a
            className={`${mktButton} mt-3 w-full gap-2 py-2.5`}
            href={chromeExtensionUrl}
            rel="noreferrer"
            target="_blank"
            onClick={() => setOpen(false)}
          >
            <IconChrome className="h-5 w-5 shrink-0" />
            <span>Add Paper to Chrome</span>
          </a>
        </div>
      ) : null}
    </div>
  );
}
