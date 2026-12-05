"use client";

import { memo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import hljs from "highlight.js/lib/common";
import { Check, Copy, FilePlus2 } from "lucide-react";

function CodeBlock({ lang, code, onInsert }: { lang: string; code: string; onInsert?: (code: string) => void }) {
  const [copied, setCopied] = useState(false);
  let html: string;
  try {
    html = lang && hljs.getLanguage(lang) ? hljs.highlight(code, { language: lang }).value : hljs.highlightAuto(code).value;
  } catch {
    html = code.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  }
  return (
    <div className="my-3 overflow-hidden rounded-lg border border-line bg-[#0e1118]">
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5 text-[11px] text-mute">
        <span>{lang || "code"}</span>
        <div className="flex gap-1">
          {onInsert && (
            <button className="btn-ghost btn-sm !py-0.5" onClick={() => onInsert(code)} title="Insert into the open file at the cursor">
              <FilePlus2 className="h-3.5 w-3.5" /> Insert
            </button>
          )}
          <button
            className="btn-ghost btn-sm !py-0.5"
            onClick={() => {
              navigator.clipboard.writeText(code);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      {/* highlight.js escapes the code it renders, so this HTML contains no user markup */}
      <pre className="overflow-x-auto p-3 font-mono text-[13px] leading-relaxed">
        <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  );
}

function MarkdownImpl({ text, onInsert }: { text: string; onInsert?: (code: string) => void }) {
  return (
    <div className="md break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        // raw HTML in model output is NOT rendered (react-markdown escapes it by default)
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {children}
            </a>
          ),
          code({ className, children }) {
            const m = /language-([\w+#-]+)/.exec(className || "");
            const code = String(children ?? "");
            if (!m && !code.includes("\n")) return <code>{children}</code>;
            return <CodeBlock lang={m?.[1] || ""} code={code.replace(/\n$/, "")} onInsert={onInsert} />;
          },
          pre: ({ children }) => <>{children}</>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

export const Markdown = memo(MarkdownImpl);
