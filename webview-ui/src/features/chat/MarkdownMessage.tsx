import { useState, type ReactNode, type ReactElement } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy, Wand2 } from "lucide-react";
import { postToExtension } from "../../bridge/vscodeApi";
import "highlight.js/styles/github-dark.css";

/** Flatten a React node tree back into its raw text (for copy / apply). */
function nodeText(node: ReactNode): string {
  if (node == null || node === false) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (typeof node === "object" && "props" in node) {
    return nodeText((node as ReactElement<{ children?: ReactNode }>).props.children);
  }
  return "";
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);

  // react-markdown renders fenced blocks as <pre><code>…</code></pre>; `children`
  // here is the inner <code> element (already highlighted by rehype-highlight).
  const codeEl = children as ReactElement<{ className?: string; children?: ReactNode }> | undefined;
  const className = codeEl?.props?.className ?? "";
  const lang = /language-([\w-]+)/.exec(className)?.[1] ?? "";
  const raw = nodeText(codeEl?.props?.children);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(raw);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be blocked in restricted webviews — silently ignore.
    }
  };

  const apply = () => postToExtension("applyGeneratedCode", { code: raw, language: lang });

  return (
    <div className="my-3 overflow-hidden rounded-2xl border border-caBorder bg-[#0b0f1a]">
      <div className="flex items-center justify-between border-b border-caBorder bg-caSurface2/40 px-3 py-1.5">
        <span className="font-mono text-[11px] uppercase tracking-wide text-slate-500">
          {lang || "code"}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            onClick={copy}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-400 hover:bg-caBg hover:text-white"
          >
            {copied ? <Check size={12} className="text-caSuccess" /> : <Copy size={12} />}
            {copied ? "Copied" : "Copy"}
          </button>
          <button
            onClick={apply}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-caPrimary hover:bg-caPrimary/10"
          >
            <Wand2 size={12} />
            Apply
          </button>
        </div>
      </div>
      <pre className="overflow-x-auto p-4 text-[13px] leading-6">
        <code className={className}>{codeEl?.props?.children}</code>
      </pre>
    </div>
  );
}

export function MarkdownMessage({ content }: { content: string }) {
  return (
    <div className="ca-markdown text-sm leading-7 text-slate-200">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          code: ({ className, children }) => {
            // Inline code only — block code is handled by the `pre` override above.
            const isBlock = /language-/.test(className ?? "");
            if (isBlock) return <code className={className}>{children}</code>;
            return (
              <code className="rounded bg-caBg px-1.5 py-0.5 font-mono text-[12.5px] text-caInfo">
                {children}
              </code>
            );
          },
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noreferrer" className="text-caInfo underline hover:text-white">
              {children}
            </a>
          ),
          ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
          h1: ({ children }) => <h1 className="mt-3 mb-2 text-lg font-black text-white">{children}</h1>,
          h2: ({ children }) => <h2 className="mt-3 mb-2 text-base font-black text-white">{children}</h2>,
          h3: ({ children }) => <h3 className="mt-2 mb-1 text-sm font-bold text-white">{children}</h3>,
          p: ({ children }) => <p className="my-2">{children}</p>,
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto">
              <table className="w-full border-collapse text-xs">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border border-caBorder bg-caSurface2/40 px-3 py-1.5 text-left font-bold text-white">
              {children}
            </th>
          ),
          td: ({ children }) => <td className="border border-caBorder px-3 py-1.5">{children}</td>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-2 border-caPrimary/50 pl-3 text-slate-400">
              {children}
            </blockquote>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
