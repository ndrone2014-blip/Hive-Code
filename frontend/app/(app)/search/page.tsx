"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { BookOpen, Code2, FileText, History, MessageSquare, Search as SearchIcon } from "lucide-react";
import { get } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { PageHeader } from "@/components/AppShell";
import { ErrorBox, Spinner } from "@/components/ui";

type Results = {
  query: string;
  searched_projects: number;
  content_projects_limited: boolean;
  results: {
    files?: { project_id: string; project: string; path: string; is_dir: boolean }[];
    content?: { project_id: string; project: string; path: string; line: number; text: string }[];
    symbols?: { project_id: string; project: string; path: string; name: string; kind: string; line: number }[];
    conversations?: { conversation_id: string; title: string; role: string; snippet: string; created_at: string }[];
    history?: { project_id: string; project: string; path: string; action: string; source: string; created_at: string }[];
    docs?: { title: string; href: string }[];
  };
};
const TYPES = [
  ["files", "Files", FileText],
  ["content", "Code", Code2],
  ["symbols", "Symbols", Code2],
  ["conversations", "Chats", MessageSquare],
  ["history", "History", History],
  ["docs", "Docs", BookOpen],
] as const;

const open = (pid: string, path: string, line?: number) => `/workspace/${pid}?open=${encodeURIComponent(path)}${line ? `&line=${line}` : ""}`;

function SearchInner() {
  const params = useSearchParams();
  const router = useRouter();
  const [q, setQ] = useState(params.get("q") || "");
  const [types, setTypes] = useState<Set<string>>(new Set(TYPES.map(([k]) => k)));
  const [regex, setRegex] = useState(false);
  const [data, setData] = useState<Results | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (q.trim().length < 2) { setData(null); return; }
    const t = setTimeout(async () => {
      setBusy(true);
      setError(null);
      router.replace(`/search?q=${encodeURIComponent(q)}`, { scroll: false });
      try {
        setData(await get<Results>(`/search?q=${encodeURIComponent(q)}&types=${[...types].join(",")}&regex=${regex}&limit=25`));
      } catch (e) { setError((e as Error).message); }
      finally { setBusy(false); }
    }, 300);
    return () => clearTimeout(t);
  }, [q, types, regex, router]);

  const r = data?.results;
  const total = r ? Object.values(r).reduce((n, list) => n + (list?.length || 0), 0) : 0;

  return (
    <div>
      <PageHeader title="Search" subtitle="Files, code, symbols, chats, file history and docs across every project you can open." />
      <div className="relative mb-3">
        <SearchIcon className="absolute left-3 top-3 h-4 w-4 text-mute" />
        <input className="input pl-9 text-base" autoFocus placeholder="Search for a file, function, error message, chat…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        {busy && <Spinner className="absolute right-3 top-3 h-4 w-4" />}
      </div>
      <div className="mb-6 flex flex-wrap items-center gap-1.5 text-xs">
        {TYPES.map(([k, l]) => (
          <button key={k} className={clsx("chip", types.has(k) && "!border-accent/50 !bg-accent/10 !text-accent2")} aria-pressed={types.has(k)}
            onClick={() => setTypes((t) => { const x = new Set(t); if (x.has(k)) x.delete(k); else x.add(k); return x.size ? x : t; })}>{l}</button>
        ))}
        <label className="ml-2 flex items-center gap-1.5 text-mute"><input type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} /> Regex for code</label>
        {data && <span className="ml-auto text-mute">{total} result{total === 1 ? "" : "s"} in {data.searched_projects} project{data.searched_projects === 1 ? "" : "s"}{data.content_projects_limited ? " (code search covers your 25 most recent)" : ""}</span>}
      </div>
      <ErrorBox message={error} />
      {q.trim().length < 2 && <p className="text-sm text-mute">Type at least two characters. Tip: press Ctrl+K anywhere to come here.</p>}
      {r && total === 0 && !busy && <p className="text-sm text-mute">Nothing found for “{data.query}”.</p>}
      <div className="space-y-6">
        {!!r?.files?.length && <Group title="Files">{r.files.map((f, i) => (
          <Row key={i} href={f.is_dir ? `/workspace/${f.project_id}` : open(f.project_id, f.path)} title={f.path} meta={f.project} mono />
        ))}</Group>}
        {!!r?.symbols?.length && <Group title="Symbols">{r.symbols.map((s, i) => (
          <Row key={i} href={open(s.project_id, s.path, s.line)} title={`${s.kind === "class" ? "◇" : "ƒ"} ${s.name}`} meta={`${s.project} · ${s.path}:${s.line}`} mono />
        ))}</Group>}
        {!!r?.content?.length && <Group title="Code">{r.content.map((c, i) => (
          <Row key={i} href={open(c.project_id, c.path, c.line)} title={c.text.trim()} meta={`${c.project} · ${c.path}:${c.line}`} mono />
        ))}</Group>}
        {!!r?.conversations?.length && <Group title="Chats">{r.conversations.map((c, i) => (
          <Row key={i} href={`/assistant?c=${c.conversation_id}`} title={c.title} meta={`${c.role} · ${timeAgo(c.created_at)} · …${c.snippet}…`} />
        ))}</Group>}
        {!!r?.history?.length && <Group title="File history">{r.history.map((h, i) => (
          <Row key={i} href={`/workspace/${h.project_id}`} title={`${h.action} ${h.path}`} meta={`${h.project} · by ${h.source} · ${timeAgo(h.created_at)}`} mono />
        ))}</Group>}
        {!!r?.docs?.length && <Group title="Docs">{r.docs.map((d, i) => <Row key={i} href={d.href} title={d.title} meta="Hive Code docs" />)}</Group>}
      </div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-mute">{title}</h2>
      <ul className="divide-y divide-line rounded-xl border border-line">{children}</ul>
    </section>
  );
}

function Row({ href, title, meta, mono }: { href: string; title: string; meta: string; mono?: boolean }) {
  return (
    <li>
      <Link href={href} className="block px-4 py-2.5 hover:bg-card/60">
        <div className={clsx("truncate text-sm", mono && "font-mono text-[13px]")}>{title}</div>
        <div className="truncate text-xs text-mute">{meta}</div>
      </Link>
    </li>
  );
}

export default function SearchPage() {
  return <Suspense fallback={<Spinner />}><SearchInner /></Suspense>;
}
