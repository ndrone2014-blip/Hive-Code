"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { AlertCircle, AlertTriangle, CheckCircle2, Copy, Eraser, Eye, FlaskConical, Info, ListChecks, Play, Plus, Search, Square, Terminal, X, XCircle } from "lucide-react";
import type { ParsedTests } from "@/lib/types";

export type TermLine = { stream: "stdout" | "stderr" | "system" | "cmd"; text: string };
export type Problem = { path: string; line: number; column: number; severity: "error" | "warning" | "info"; message: string; source?: string };

export type BottomTab = "terminal" | "problems" | "tests" | "preview";
export type TermSession = { id: string; name: string; lines: TermLine[] };

export function BottomPanel({
  tab,
  setTab,
  lines,
  onClear,
  onCommand,
  running,
  onStop,
  stdin,
  setStdin,
  problems,
  onJump,
  testCommand,
  setTestCommand,
  onRunTests,
  testResult,
  preview,
  serverExec,
  sessions,
  activeSession,
  onSession,
  onNewSession,
  onCloseSession,
}: {
  tab: BottomTab;
  setTab: (t: BottomTab) => void;
  lines: TermLine[];
  onClear: () => void;
  onCommand: (cmd: string) => void;
  running: boolean;
  onStop: () => void;
  stdin: string;
  setStdin: (s: string) => void;
  problems: Problem[];
  onJump: (p: Problem) => void;
  testCommand: string;
  setTestCommand: (s: string) => void;
  onRunTests: () => void;
  testResult: { passed: boolean; output: string; where: string; tests?: ParsedTests | null; ms?: number } | null;
  preview: React.ReactNode;
  serverExec: boolean;
  sessions: TermSession[];
  activeSession: string;
  onSession: (id: string) => void;
  onNewSession: () => void;
  onCloseSession: (id: string) => void;
}) {
  const [cmd, setCmd] = useState("");
  const [hist, setHist] = useState<string[]>([]);
  const [hi, setHi] = useState(-1);
  const [find, setFind] = useState<string | null>(null);
  const outRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (find === null) outRef.current?.scrollTo({ top: outRef.current.scrollHeight });
  }, [lines, find]);
  const shown = useMemo(() => (find ? lines.filter((l) => l.text.toLowerCase().includes(find.toLowerCase())) : lines), [lines, find]);
  const errors = problems.filter((p) => p.severity === "error").length;
  const warnings = problems.filter((p) => p.severity === "warning").length;

  const tabs: [BottomTab, string, React.ElementType, React.ReactNode?][] = [
    ["terminal", "Terminal", Terminal],
    ["problems", "Problems", ListChecks, problems.length ? <span className={clsx("ml-1 rounded-full px-1.5 text-[10px]", errors ? "bg-bad/20 text-bad" : "bg-warn/20 text-warn")}>{problems.length}</span> : null],
    ["tests", "Tests", FlaskConical, testResult ? (testResult.passed ? <CheckCircle2 className="ml-1 h-3 w-3 text-ok" /> : <XCircle className="ml-1 h-3 w-3 text-bad" />) : null],
    ["preview", "Preview", Eye],
  ];

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg2">
      <div className="flex h-9 shrink-0 items-stretch justify-between border-b border-line px-1.5" role="tablist" aria-label="Bottom panel">
        <div className="flex overflow-x-auto">
          {tabs.map(([id, label, Icon, badge]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={clsx("-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 text-[12px] font-medium transition-colors duration-150", tab === id ? "border-accent text-ink" : "border-transparent text-mute hover:text-ink")}>
              <Icon className={clsx("h-3.5 w-3.5", tab === id && "text-accent")} /> {label} {badge}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {tab === "terminal" && running && <button className="btn-ghost btn-sm !py-0.5 text-bad" onClick={onStop}><Square className="h-3 w-3" /> Stop</button>}
          {tab === "terminal" && <button className={clsx("icon-btn", find !== null && "bg-card2 text-ink")} onClick={() => setFind(find === null ? "" : null)} aria-label="Search terminal output" title="Search output"><Search className="h-3.5 w-3.5" /></button>}
          {tab === "terminal" && <button className="icon-btn" onClick={() => navigator.clipboard.writeText(lines.map((l) => l.text).join("\n"))} aria-label="Copy terminal output" title="Copy all output"><Copy className="h-3.5 w-3.5" /></button>}
          {tab === "terminal" && <button className="icon-btn" onClick={onClear} aria-label="Clear terminal" title="Clear"><Eraser className="h-3.5 w-3.5" /></button>}
        </div>
      </div>

      {tab === "terminal" && (
        <div className="flex min-h-0 flex-1">
          <div className="hidden w-36 shrink-0 flex-col gap-px border-r border-line bg-bg2 p-1 sm:flex" role="tablist" aria-label="Terminal sessions">
            {sessions.map((t) => (
              <div key={t.id} className={clsx("group flex items-center gap-1 rounded-[4px] px-2 py-1 text-[11.5px] transition-colors", t.id === activeSession ? "bg-card2 text-ink" : "text-mute hover:bg-card hover:text-ink")}>
                <button role="tab" aria-selected={t.id === activeSession} className="flex min-w-0 flex-1 items-center gap-1 truncate text-left" onClick={() => onSession(t.id)}><Terminal className="h-3 w-3 shrink-0" />{t.name}</button>
                {sessions.length > 1 && <button className="opacity-0 group-hover:opacity-100" aria-label={`Close ${t.name}`} onClick={() => onCloseSession(t.id)}><X className="h-3 w-3" /></button>}
              </div>
            ))}
            <button className="mx-2 mt-1 flex items-center gap-1 text-[11px] text-mute hover:text-ink" onClick={onNewSession}><Plus className="h-3 w-3" /> New</button>
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            {find !== null && (
              <div className="flex items-center gap-1 border-b border-line px-2 py-1">
                <input className="input !py-0.5 text-xs" autoFocus placeholder="Filter output…" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Filter terminal output" onKeyDown={(e) => e.key === "Escape" && setFind(null)} />
                <span className="shrink-0 text-[10.5px] text-mute">{shown.length}/{lines.length}</span>
              </div>
            )}
            <div ref={outRef} className="min-h-0 flex-1 overflow-y-auto bg-editor px-4 py-2.5 font-mono text-[12.5px] leading-[1.6]" aria-live="polite">
              {lines.length === 0 && (
                <div className="text-mute">
                  Hive terminal. Press ▶ Run to run the open file, or type <span className="text-ink">help</span>.
                  {serverExec ? " Commands like pytest, python, node run in an isolated sandbox." : " Code runs in your browser (Python, JavaScript, TypeScript)."}
                </div>
              )}
              {shown.map((l, i) => (
                <div key={i} className={clsx("whitespace-pre-wrap break-words", l.stream === "stderr" && "text-bad", l.stream === "system" && "text-mute", l.stream === "cmd" && "text-accent2")}>
                  {l.text}
                </div>
              ))}
            </div>
            <form className="flex items-center gap-2 border-t border-line bg-editor px-4 py-1.5" onSubmit={(e) => {
              e.preventDefault();
              if (!cmd.trim()) return;
              onCommand(cmd.trim());
              setHist((h) => [cmd.trim(), ...h].slice(0, 50));
              setHi(-1);
              setCmd("");
            }}>
              <span className="font-mono text-xs text-accent">❯</span>
              <input className="flex-1 bg-transparent font-mono text-[12.5px] outline-none placeholder:text-mute/60" value={cmd} onChange={(e) => setCmd(e.target.value)}
                placeholder={serverExec ? "pytest -q   ·   python main.py   ·   node index.js   ·   help" : "run main.py   ·   ls   ·   help"}
                aria-label="Terminal command"
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp") { e.preventDefault(); const n = Math.min(hi + 1, hist.length - 1); if (n >= 0) { setHi(n); setCmd(hist[n]); } }
                  if (e.key === "ArrowDown") { e.preventDefault(); const n = hi - 1; setHi(n); setCmd(n >= 0 ? hist[n] : ""); }
                }} />
            </form>
          </div>
          <div className="hidden w-56 shrink-0 flex-col border-l border-line p-2.5 lg:flex">
            <label className="mb-1 text-[11px] text-mute" htmlFor="stdin">Program input (one answer per line, used by input())</label>
            <textarea id="stdin" className="input min-h-0 flex-1 resize-none font-mono text-xs" value={stdin} onChange={(e) => setStdin(e.target.value)} placeholder={"Alice\n42"} />
          </div>
        </div>
      )}

      {tab === "problems" && (
        <div className="min-h-0 flex-1 overflow-y-auto py-1 text-[13px]">
          {problems.length === 0 ? (
            <div className="flex items-center gap-2 px-3 py-2 text-ok"><CheckCircle2 className="h-4 w-4" /> No problems found in open files. Nice!</div>
          ) : (
            <>
              <div className="px-3 pb-1 text-[11px] text-mute">{errors} error(s), {warnings} warning(s). Click to jump; press Ctrl+. on a problem for AI fixes.</div>
              {problems.map((p, i) => {
                const Icon = p.severity === "error" ? AlertCircle : p.severity === "warning" ? AlertTriangle : Info;
                return (
                  <button key={i} className="flex w-full items-start gap-2 px-3 py-1 text-left hover:bg-card2" onClick={() => onJump(p)}>
                    <Icon className={clsx("mt-0.5 h-3.5 w-3.5 shrink-0", p.severity === "error" ? "text-bad" : p.severity === "warning" ? "text-warn" : "text-accent2")} />
                    <span className="min-w-0 flex-1 whitespace-pre-wrap">{p.message}</span>
                    <span className="shrink-0 font-mono text-[11px] text-mute">{p.path}:{p.line}{p.source ? ` · ${p.source}` : ""}</span>
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}

      {tab === "tests" && (
        <div className="flex min-h-0 flex-1 flex-col p-3">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); onRunTests(); }}>
            <input className="input flex-1 font-mono text-xs" value={testCommand} onChange={(e) => setTestCommand(e.target.value)} aria-label="Test command" />
            <button className="btn-primary btn-sm" disabled={running}><Play className="h-3.5 w-3.5" /> Run tests</button>
          </form>
          <p className="mt-1.5 text-[11px] text-mute">
            {serverExec ? "Tests run in an isolated server sandbox (no network, time-limited)." : "No server sandbox here: Python tests (pytest) run in your browser; other test runners need the server sandbox."}
          </p>
          {testResult && (
            <div className="mt-2 min-h-0 flex-1 overflow-auto rounded-lg border border-line bg-bg p-2">
              <div className={clsx("mb-1 flex items-center gap-1.5 text-sm font-medium", testResult.passed ? "text-ok" : "text-bad")}>
                {testResult.passed ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />} {testResult.passed ? "Tests passed" : "Tests failed"} <span className="text-xs font-normal text-mute">({testResult.where})</span>
              </div>
              {testResult.tests && (
                <div className="mb-2 flex flex-wrap gap-2 text-xs">
                  <span className="rounded bg-ok/15 px-2 py-0.5 text-ok">{testResult.tests.passed ?? "?"} passed</span>
                  <span className="rounded bg-bad/15 px-2 py-0.5 text-bad">{testResult.tests.failed ?? "?"} failed</span>
                  <span className="rounded bg-warn/15 px-2 py-0.5 text-warn">{testResult.tests.skipped ?? "?"} skipped</span>
                  {testResult.tests.duration_s !== null && <span className="rounded bg-card2 px-2 py-0.5 text-mute">{testResult.tests.duration_s}s</span>}
                  {testResult.tests.passed === null && <span className="text-mute">(the runner printed no summary Hive Code recognises; result is from the exit code)</span>}
                </div>
              )}
              {testResult.tests?.failures?.length ? <ul className="mb-2 text-xs text-bad">{testResult.tests.failures.map((f, i) => <li key={i}>✗ {f.name}{f.message ? ` — ${f.message}` : ""}</li>)}</ul> : null}
              <pre className="whitespace-pre-wrap font-mono text-[12px]">{testResult.output}</pre>
            </div>
          )}
        </div>
      )}

      {tab === "preview" && <div className="min-h-0 flex-1">{preview}</div>}
    </div>
  );
}
