import type { Components } from 'react-markdown';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const components: Components = {
  p: ({ children }) => (
    <p className="mt-2 text-xs font-sans leading-relaxed text-neutral-700 first:mt-0">{children}</p>
  ),
  ul: ({ children }) => (
    <ul className="mt-2 list-disc space-y-1 pl-4 font-sans text-xs text-neutral-700">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mt-2 list-decimal space-y-1 pl-4 font-sans text-xs text-neutral-700">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-neutral-900">{children}</strong>,
  em: ({ children }) => <em className="italic text-neutral-700">{children}</em>,
  h1: ({ children }) => (
    <h3 className="mt-4 font-sans text-sm font-semibold text-neutral-900 first:mt-0">{children}</h3>
  ),
  h2: ({ children }) => (
    <h3 className="mt-4 font-sans text-sm font-semibold text-neutral-900 first:mt-0">{children}</h3>
  ),
  h3: ({ children }) => (
    <h3 className="mt-3 font-sans text-sm font-semibold text-neutral-900 first:mt-0">{children}</h3>
  ),
  blockquote: ({ children }) => (
    <blockquote className="mt-2 font-sans text-xs italic text-neutral-600">{children}</blockquote>
  ),
  hr: () => <hr className="my-4 border-neutral-200" />,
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
    <pre className="mt-2 overflow-x-auto rounded-md bg-neutral-100 p-2 font-mono text-[11px] text-neutral-800 [&_code]:bg-transparent">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full border-collapse font-sans text-xs text-neutral-800">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-neutral-50">{children}</thead>,
  th: ({ children }) => (
    <th className="px-2 py-1 text-left text-xs font-semibold text-neutral-900">{children}</th>
  ),
  td: ({ children }) => <td className="px-2 py-1 text-xs text-neutral-700">{children}</td>,
  tr: ({ children }) => <tr>{children}</tr>,
};

export function AiSummaryMarkdown({ markdown }: { markdown: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {markdown}
    </ReactMarkdown>
  );
}
