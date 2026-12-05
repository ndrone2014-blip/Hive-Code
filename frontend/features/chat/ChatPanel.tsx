"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ArrowUp, Bot, FileCode2, RefreshCw, Square, User as UserIcon } from "lucide-react";
import { ApiError, get, stream } from "@/lib/api";
import type { ChatMessage, ProviderInfo } from "@/lib/types";
import { Markdown } from "@/components/Markdown";
import { ErrorBox, HexIcon } from "@/components/ui";

export function useProviders() {
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  useEffect(() => {
    get<{ providers: ProviderInfo[] }>("/ai/providers").then((r) => setProviders(r.providers)).catch(() => undefined);
  }, []);
  return providers;
}

export function ProviderSelect({ value, onChange, providers }: { value: string; onChange: (v: string) => void; providers: ProviderInfo[] }) {
  return (
    <select className="input !w-auto !py-1 text-xs" value={value} onChange={(e) => onChange(e.target.value)} aria-label="AI provider">
      <option value="auto">Automatic</option>
      {providers.map((p) => (
        <option key={p.name} value={p.name} disabled={!p.configured}>
          {p.label}
          {!p.configured ? " (not set up)" : p.source === "user" ? " (your key)" : ""}
        </option>
      ))}
    </select>
  );
}

const SUGGESTIONS = [
  "Explain what a REST API is with a small example",
  "Write a Python function that checks if a word is a palindrome",
  "Why does my JavaScript say “undefined is not a function”?",
  "Make a simple HTML page with a dark navbar",
];

export type EditorContext = { file_path?: string; file_content?: string; selection?: string } | null;

export function ChatPanel({
  conversationId,
  ensureConversation,
  getContext,
  onInsert,
  onTitle,
  compact,
}: {
  conversationId: string | null;
  ensureConversation: () => Promise<string>;
  getContext?: () => EditorContext;
  onInsert?: (code: string) => void;
  onTitle?: () => void;
  compact?: boolean;
}) {
  const providers = useProviders();
  const [provider, setProvider] = useState("auto");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<string | null>(null);
  const [ctxFiles, setCtxFiles] = useState<string[]>([]);
  const [useFile, setUseFile] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const createdHere = useRef<string | null>(null); // conversation created by this panel mid-send
  const sending = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);
  const noProviders = providers.length > 0 && providers.every((p) => !p.configured);

  useEffect(() => {
    setError(null);
    if (!conversationId) {
      setMessages([]);
      return;
    }
    if (createdHere.current === conversationId || sending.current) return; // already showing it live
    get<{ messages: ChatMessage[] }>(`/conversations/${conversationId}`)
      .then((c) => setMessages(c.messages))
      .catch((e) => setError(e.message));
  }, [conversationId]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const run = useCallback(
    async (content: string, regenerate = false) => {
      setError(null);
      setBusy(true);
      sending.current = true;
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let cid: string;
      try {
        if (conversationId) cid = conversationId;
        else {
          cid = await ensureConversation();
          createdHere.current = cid;
        }
      } catch (e) {
        setError((e as Error).message);
        setBusy(false);
        sending.current = false;
        return;
      }
      setMessages((m) => {
        let base = m;
        if (regenerate) {
          while (base.length && base[base.length - 1].role === "assistant") base = base.slice(0, -1);
        } else {
          base = [...base, { id: `u${Date.now()}`, role: "user", content }];
        }
        return [...base, { id: `a${Date.now()}`, role: "assistant", content: "" }];
      });
      const ctx = useFile && getContext ? getContext() : null;
      try {
        await stream(
          `/conversations/${cid}/messages`,
          { content, provider, regenerate, ...(ctx || {}) },
          {
            onMeta: (d) => { setMeta(`${d.provider_label} · ${d.model}${d.source === "user" ? " · your key" : ""}`); setCtxFiles(d.context_files || []); },
            onDelta: (t) =>
              setMessages((m) => {
                const copy = m.slice();
                const last = copy[copy.length - 1];
                copy[copy.length - 1] = { ...last, content: last.content + t };
                return copy;
              }),
            onError: (msg) => setError(msg),
          },
          ctrl.signal,
        );
        onTitle?.();
      } catch (e) {
        if ((e as Error).name !== "AbortError") {
          setError(e instanceof ApiError ? e.message : "Connection lost while streaming.");
          setMessages((m) => (m.length && m[m.length - 1].role === "assistant" && !m[m.length - 1].content ? m.slice(0, -1) : m));
        }
      } finally {
        setBusy(false);
        sending.current = false;
        abortRef.current = null;
      }
    },
    [conversationId, ensureConversation, provider, getContext, useFile, onTitle],
  );

  function send(e?: React.FormEvent) {
    e?.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    run(text);
  }

  const ctxPreview = getContext?.();

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={clsx("flex-1 overflow-y-auto", compact ? "px-3 py-3" : "px-2 py-4 md:px-6")}>
        {noProviders && (
          <div className="mb-4 rounded-lg border border-accent/30 bg-accent/[0.06] p-3 text-[13px] text-accent2">
            No AI provider is set up yet. Add a free Gemini, Groq or OpenRouter key in{" "}
            <Link href="/settings#providers" className="underline">Settings → AI Providers</Link>.
          </div>
        )}
        {messages.length === 0 && (
          <div className="mx-auto max-w-xl py-8 text-center">
            <HexIcon icon={Bot} size={44} className="mx-auto" />
            <p className="mt-3 font-medium">Ask Hive anything about code</p>
            <p className="mt-1 text-sm text-mute">Generate, explain, debug or refactor in any language.</p>
            {!compact && (
              <div className="mt-6 grid gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="card card-hover flex flex-col justify-start p-3 text-left text-[13px] text-mute hover:text-ink" onClick={() => run(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="mx-auto max-w-3xl space-y-5">
          {messages.map((m, i) => (
            <div key={m.id} className="flex gap-3">
              <div className={clsx("hex mt-0.5 flex h-[30px] w-7 shrink-0 items-center justify-center", m.role === "user" ? "bg-card2" : "bg-accent/15")}>
                {m.role === "user" ? <UserIcon className="h-3.5 w-3.5 text-mute" /> : <Bot className="h-3.5 w-3.5 text-accent" />}
              </div>
              <div className="min-w-0 flex-1">
                {m.role === "user" ? (
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">{m.content}</p>
                ) : m.content ? (
                  <Markdown text={m.content} onInsert={onInsert} />
                ) : m.error ? (
                  <p className="text-sm text-bad">{m.error}</p>
                ) : busy && i === messages.length - 1 ? (
                  <div className="typing flex gap-1 pt-2 text-accent" aria-label="Hive is thinking">
                    <span>●</span><span>●</span><span>●</span>
                  </div>
                ) : null}
                {m.role === "assistant" && m.provider && <p className="mt-1 text-[10px] text-mute">{m.provider} · {m.model}</p>}
              </div>
            </div>
          ))}
        </div>
        <div ref={bottom} />
      </div>

      <div className={clsx("border-t border-line", compact ? "p-2" : "p-3 md:px-6")}>
        <div className="mx-auto max-w-3xl">
          <ErrorBox message={error} className="mb-2" />
          <form onSubmit={send} className="card flex flex-col gap-2 p-2 transition-[border-color,box-shadow] focus-within:border-accent/60 focus-within:ring-3 focus-within:ring-accent/10">
            <textarea
              className="max-h-48 min-h-[44px] w-full resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-mute/70"
              placeholder="Ask Hive to write, explain or fix code…  (Enter to send, Shift+Enter for a new line)"
              value={input}
              aria-label="Message"
              rows={compact ? 2 : 2}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <ProviderSelect value={provider} onChange={setProvider} providers={providers} />
                {getContext && ctxPreview?.file_path && (
                  <label className="chip cursor-pointer select-none" title="Send the open file (and selection) as context">
                    <input type="checkbox" className="accent-accent" checked={useFile} onChange={(e) => setUseFile(e.target.checked)} />
                    <FileCode2 className="h-3 w-3" /> {ctxPreview.file_path.split("/").pop()}
                    {ctxPreview.selection ? " + selection" : ""}
                  </label>
                )}
                {meta && !compact && <span className="hidden text-[11px] text-mute md:inline">{meta}</span>}
                {ctxFiles.length > 0 && (
                  <span className="chip" title={`Files the AI read for the last answer (only the relevant ones are sent):\n${ctxFiles.join("\n")}`}>
                    <FileCode2 className="h-3 w-3" /> {ctxFiles.length} file{ctxFiles.length > 1 ? "s" : ""} in context
                  </span>
                )}
              </div>
              <div className="flex gap-1.5">
                {!busy && messages.some((m) => m.role === "assistant") && (
                  <button type="button" className="btn-ghost btn-sm" onClick={() => run("", true)} title="Regenerate the last answer">
                    <RefreshCw className="h-3.5 w-3.5" /> Regenerate
                  </button>
                )}
                {busy ? (
                  <button type="button" className="btn-secondary btn-sm" onClick={() => abortRef.current?.abort()}>
                    <Square className="h-3.5 w-3.5" /> Stop
                  </button>
                ) : (
                  <button className="btn-primary btn-sm" disabled={!input.trim()} aria-label="Send">
                    <ArrowUp className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
