'use client';

import type { Components } from 'react-markdown';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useMemo } from 'react';

/**
 * Compact prose for assistant bubbles (matches dashboard chat typography).
 * Streams safely: incremental tokens re-parse each frame; stray `*` / incomplete fences
 * usually render literally until balanced (no synchronous throws from remark).
 */
const chatComponents: Components = {
  p: ({ children }) => (
    <p className="mt-3 text-[13px] font-sans leading-snug tracking-normal text-neutral-900 first:mt-0 sm:text-[13px]">{children}</p>
  ),
  ul: ({ children }) => (
    <ul className="my-3 list-disc space-y-1.5 pl-5 font-sans text-[13px] leading-snug text-neutral-900 first:mt-0">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-3 list-decimal space-y-1.5 pl-5 font-sans text-[13px] leading-snug text-neutral-900 first:mt-0">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed [&>ul]:mt-2 [&>ol]:mt-2 [&>p]:mt-2">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-neutral-950">{children}</strong>,
  em: ({ children }) => <em className="italic text-neutral-800">{children}</em>,
  h1: ({ children }) => (
    <h1 className="mt-5 scroll-m-20 border-b border-neutral-100 pb-1.5 font-sans text-sm font-semibold text-neutral-950 first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-5 scroll-m-20 border-b border-neutral-100 pb-1.5 font-sans text-sm font-semibold text-neutral-950 first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-4 scroll-m-20 pb-0.5 font-sans text-[13px] font-semibold text-neutral-950 first:mt-0">{children}</h3>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 border-neutral-200 pl-3 font-sans text-[13px] italic leading-snug text-neutral-700">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-4 border-neutral-200" />,
  a: ({ href, children }) => (
    <a
      href={href}
      className="font-sans text-[13px] text-neutral-900 underline underline-offset-2 hover:text-neutral-700"
      target="_blank"
      rel="noreferrer noopener"
    >
      {children}
    </a>
  ),
  code: ({ className, children, ...props }) => {
    const isBlock = typeof className === 'string' && className.includes('language-');
    if (isBlock) {
      return (
        <code className={`${className ?? ''} font-mono text-[11px] text-neutral-800`} {...props}>
          {children}
        </code>
      );
    }
    return (
      <code className="rounded bg-neutral-200/80 px-1 py-px font-mono text-[11px] text-neutral-900" {...props}>
        {children}
      </code>
    );
  },
  pre: ({ children }) => (
    <pre className="my-3 max-w-full overflow-x-auto rounded-md bg-neutral-100 p-3 font-mono text-[11px] text-neutral-800 [&_code]:bg-transparent">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="my-3 max-w-full overflow-x-auto rounded-md border border-neutral-100">
      <table className="w-full min-w-[max-content] border-collapse font-sans text-[12px] text-neutral-800">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-neutral-50/80">{children}</thead>,
  th: ({ children }) => (
    <th className="border border-neutral-100 px-2.5 py-2 text-left text-[11px] font-semibold text-neutral-900">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border border-neutral-100 px-2.5 py-2 align-top text-[12px] leading-snug text-neutral-800">{children}</td>
  ),
  tr: ({ children }) => <tr>{children}</tr>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
};

export function AgentChatMarkdown({ markdown }: { markdown: string }) {
  const text = markdown ?? '';

  /** Stable refs for ReactMarkdown plugins / component map reduce churn while streaming tokens grow. */
  const plugins = useMemo(() => [remarkGfm], []);

  if (text.length === 0) {
    return null;
  }

  return (
    <div className="min-w-0 max-w-full">
      <ReactMarkdown remarkPlugins={plugins} components={chatComponents}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
