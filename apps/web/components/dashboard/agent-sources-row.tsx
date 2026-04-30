'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { domainOnlyForSourcesRow, parseWebSourceLines, sourceTokenToUrl } from '@/components/dashboard/split-web-sources';

function faviconSrcForHref(href: string): string {
  try {
    const u = new URL(href);
    return `https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(u.hostname)}`;
  } catch {
    return `https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(href.replace(/^https?:\/\//i, '').split(/[/:?#]/)[0] ?? '')}`;
  }
}

/** Prefer verbatim https URL when the model pasted it; else normalized href from token. */
function canonicalPageUrl(tok: string, normalizedHref: string): string {
  const t = tok.trim();
  if (/^https?:\/\//i.test(t)) return t.replace(/\s+/g, '').trimEnd();
  return normalizedHref.trim();
}

/**
 * Single bordered shell: collapsible preview row + expandable list inline (not a detached floater).
 * Compact `px-2 py-1`; full-width hit targets for toggle row and link rows.
 */
export function AgentChatSourcesRow({ sourcesText }: { sourcesText: string }) {
  const tokens = parseWebSourceLines(sourcesText);
  const entries = useMemo(() => {
    return tokens
      .map((tok) => {
        const normalized = sourceTokenToUrl(tok);
        if (!normalized) return null;
        const href = canonicalPageUrl(tok, normalized);
        if (!href) return null;
        const domainCollapse = domainOnlyForSourcesRow(href);
        return { tok, href, displayUrl: href, domainCollapse };
      })
      .filter((e): e is NonNullable<typeof e> => e != null);
  }, [tokens]);

  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    const onPointer = (e: MouseEvent | PointerEvent) => {
      const t = wrapRef.current;
      if (!t || !(e.target instanceof Node)) return;
      if (!t.contains(e.target)) close();
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open, close]);

  if (entries.length === 0) return null;

  const collapsedPreview = [...new Set(entries.map((e) => e.domainCollapse))].join(' · ');
  const fullTitleAttr = entries.map((e) => e.displayUrl).join(' · ').slice(0, 4000);

  return (
    <div ref={wrapRef} className="relative mt-0 w-full min-w-0">
      <div className="w-full min-w-0 rounded-xl border border-neutral-200 px-2 py-1">
        <button
          type="button"
          className="flex w-full min-w-0 cursor-pointer flex-nowrap items-center gap-2 rounded-lg px-0 py-1 text-left outline-none transition-colors hover:bg-neutral-50 focus-visible:ring-2 focus-visible:ring-neutral-300"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={open ? 'Collapse sources list' : 'Expand sources list'}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="shrink-0 whitespace-nowrap text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
            Sources:
          </span>
          <span
            className="min-w-0 flex-1 truncate border-0 p-0 text-left font-sans text-[12px] leading-tight text-neutral-800"
            title={fullTitleAttr}
          >
            {collapsedPreview}
          </span>
          <span className="inline-flex shrink-0 items-center justify-center rounded-md p-0 text-neutral-500" aria-hidden>
            <svg
              className={`h-4 w-4 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
              viewBox="0 0 24 24"
              fill="none"
            >
              <path
                d="M6 9l6 6 6-6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        </button>

        {open ? (
          <div id={panelId} className="mt-1 max-h-52 overflow-y-auto border-t border-neutral-100 px-0 py-0 paper-scrollbar-hidden" aria-label="Source links">
            <ul className="m-0 list-none p-0">
              {entries.map((e, i) => (
                <li key={`${e.href}-${i}`} className="m-0 p-0">
                  <a
                    href={e.href}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="flex min-w-0 cursor-pointer flex-nowrap items-center gap-2 rounded-md px-2 py-1 text-left font-sans text-[12px] leading-tight outline-none hover:bg-neutral-50 focus-visible:ring-2 focus-visible:ring-neutral-300"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={faviconSrcForHref(e.href)}
                      alt=""
                      width={18}
                      height={18}
                      className="size-[18px] shrink-0 rounded-sm bg-white"
                      loading="lazy"
                    />
                    <span className="min-w-0 flex-1 truncate font-medium text-neutral-900" title={e.displayUrl}>
                      {e.displayUrl}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
