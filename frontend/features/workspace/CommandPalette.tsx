"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { ChevronRight, FileCode2, Hash, TerminalSquare } from "lucide-react";

export type Command = { id: string; label: string; group: string; shortcut?: string; run: () => void; disabled?: boolean };
export type SymbolHit = { name: string; kind: string; path: string; line: number };

/** Fuzzy score: every query char must appear in order; contiguous runs and word starts score higher. */
export function fuzzy(query: string, text: string): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let score = 0, ti = 0, run = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found === -1) return 0;
    run = found === ti ? run + 1 : 1;
    score += run * 2 + (found === 0 || "/._- ".includes(t[found - 1]) ? 3 : 0);
    ti = found + 1;
  }
  return score - t.length * 0.01;
}

export function CommandPalette({ open, initial, onClose, commands, files, onOpenFile, searchSymbols }: {
  open: boolean;
  initial: string;
  onClose: () => void;
  commands: Command[];
  files: string[];
  onOpenFile: (path: string, line?: number) => void;
  searchSymbols: (q: string) => Promise<SymbolHit[]>;
}) {
  const [q, setQ] = useState(initial);
  const [sel, setSel] = useState(0);
  const [symbols, setSymbols] = useState<SymbolHit[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Reset the query while rendering the opening frame, so the input mounts with it and no keystroke is lost.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setQ(initial); setSel(0); }
  }
  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);

  const mode: "commands" | "symbols" | "line" | "files" = q.startsWith(">") ? "commands" : q.startsWith("@") || q.startsWith("#") ? "symbols" : q.startsWith(":") ? "line" : "files";
  const term = mode === "files" ? q.trim() : q.slice(1).trim();

  useEffect(() => {
    if (mode !== "symbols" || !open) return;
    const t = setTimeout(() => searchSymbols(term).then(setSymbols).catch(() => setSymbols([])), 150);
    return () => clearTimeout(t);
  }, [term, mode, open, searchSymbols]);

  const items = useMemo(() => {
    if (mode === "commands") {
      return commands.filter((c) => !c.disabled).map((c) => ({ c, s: fuzzy(term, `${c.group}: ${c.label}`) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 60)
        .map(({ c }) => ({ key: c.id, icon: TerminalSquare, label: c.label, detail: c.group, right: c.shortcut, run: c.run }));
    }
    if (mode === "symbols") {
      return symbols.slice(0, 60).map((s) => ({ key: `${s.path}:${s.line}:${s.name}`, icon: Hash, label: s.name, detail: `${s.kind} · ${s.path}:${s.line}`, right: undefined, run: () => onOpenFile(s.path, s.line) }));
    }
    if (mode === "line") {
      const n = parseInt(term, 10);
      return n > 0 ? [{ key: "line", icon: ChevronRight, label: `Go to line ${n}`, detail: "in the current file", right: undefined, run: () => onOpenFile("", n) }] : [];
    }
    return files.map((f) => ({ f, s: fuzzy(term, f) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 60)
      .map(({ f }) => ({ key: f, icon: FileCode2, label: f.split("/").pop() || f, detail: f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "", right: undefined, run: () => onOpenFile(f) }));
  }, [mode, term, commands, files, symbols, onOpenFile]);

  useEffect(() => { setSel(0); }, [q]);
  useEffect(() => { listRef.current?.children[sel]?.scrollIntoView({ block: "nearest" }); }, [sel]);

  if (!open) return null;
  return (
    <div className="overlay-in fixed inset-0 z-[70] flex items-start justify-center bg-black/55 pt-[12vh]" onMouseDown={onClose}>
      <div className="animate-pop w-[min(660px,92vw)] overflow-hidden rounded-xl border border-line2 bg-card shadow-float" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Command palette">
        <input ref={inputRef} autoFocus className="h-12 w-full border-b border-line bg-transparent px-4 text-[14px] outline-none placeholder:text-faint" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Search files · > commands · @ symbols · : line" aria-label="Command palette input"
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); const it = items[sel]; if (it) { onClose(); it.run(); } }
          }} />
        <ul ref={listRef} className="max-h-[50vh] overflow-y-auto p-1.5" role="listbox">
          {items.map((it, i) => (
            <li key={it.key} role="option" aria-selected={i === sel}>
              <button className={clsx("relative flex h-9 w-full items-center gap-2.5 rounded-md px-3 text-left text-[13px] transition-colors duration-75", i === sel ? "bg-card2 text-ink before:absolute before:inset-y-2 before:left-0 before:w-[2px] before:rounded-full before:bg-accent" : "text-ink/90 hover:bg-card2")} onMouseEnter={() => setSel(i)} onClick={() => { onClose(); it.run(); }}>
                <it.icon className={clsx("h-4 w-4 shrink-0", i === sel ? "text-accent" : "text-faint")} strokeWidth={1.75} />
                <span className="truncate">{it.label}</span>
                <span className="truncate text-xs text-mute">{it.detail}</span>
                {it.right && <kbd className="kbd ml-auto shrink-0 px-1.5">{it.right}</kbd>}
              </button>
            </li>
          ))}
          {items.length === 0 && <li className="px-4 py-3 text-sm text-mute">{mode === "symbols" && !term ? "Type a function or class name." : "No matches."}</li>}
        </ul>
        <div className="border-t border-line bg-bg2 px-4 py-2 text-[11px] text-faint">↑↓ to move · Enter to run · Esc to close · type <b>&gt;</b> for commands, <b>@</b> for symbols, <b>:</b> for a line</div>
      </div>
    </div>
  );
}
