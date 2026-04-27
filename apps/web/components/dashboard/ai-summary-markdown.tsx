import type { Components } from 'react-markdown';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const components: Components = {
  p: ({ children }) => (
    <p className="mt-3 text-xs font-sans leading-relaxed text-neutral-700 first:mt-0">{children}</p>
  ),
  ul: ({ children }) => (
    <ul className="my-4 list-disc space-y-2.5 pl-5 font-sans text-xs text-neutral-700 first:mt-0">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-4 list-decimal space-y-2.5 pl-5 font-sans text-xs text-neutral-700 first:mt-0">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed [&>ul]:mt-2 [&>ol]:mt-2 [&>p]:mt-2">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-neutral-900">{children}</strong>,
  em: ({ children }) => <em className="italic text-neutral-700">{children}</em>,
  h1: ({ children }) => (
    <h1 className="mt-10 scroll-m-20 border-b border-neutral-100 pb-2 font-sans text-sm font-semibold tracking-tight text-neutral-900 first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-9 scroll-m-20 border-b border-neutral-100 pb-2 font-sans text-sm font-semibold tracking-tight text-neutral-900 first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-8 scroll-m-20 pb-1 font-sans text-sm font-semibold tracking-tight text-neutral-900 first:mt-0">
      {children}
    </h3>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-4 border-l-2 border-neutral-200 pl-3 font-sans text-xs italic leading-relaxed text-neutral-600">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-8 border-neutral-200" />,
  a: ({ href, children }) => (
    <a
      href={href}
      className="font-sans text-xs text-neutral-900 underline underline-offset-2 hover:text-neutral-700"
      target="_blank"
      rel="noreferrer"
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
      <code className="rounded bg-neutral-100 px-1 py-0.5 font-mono text-[11px] text-neutral-800" {...props}>
        {children}
      </code>
    );
  },
  pre: ({ children }) => (
    <pre className="my-4 overflow-x-auto rounded-md bg-neutral-100 p-3 font-mono text-[11px] text-neutral-800 [&_code]:bg-transparent">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="my-5 overflow-x-auto">
      <table className="w-full border-collapse font-sans text-xs text-neutral-800">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-neutral-50">{children}</thead>,
  th: ({ children }) => (
    <th className="px-3 py-2.5 text-left text-xs font-semibold text-neutral-900">{children}</th>
  ),
  td: ({ children }) => (
    <td className="px-3 py-2.5 align-top text-xs leading-relaxed text-neutral-700">{children}</td>
  ),
  tr: ({ children }) => <tr>{children}</tr>,
};

export function AiSummaryMarkdown({ markdown }: { markdown: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {markdown}
    </ReactMarkdown>
  );
}
