"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { AlertCircle, AlertTriangle, CheckCircle2, Eraser, Eye, FlaskConical, Info, ListChecks, Play, RefreshCw, Square, Terminal, XCircle } from "lucide-react";

export type TermLine = { stream: "stdout" | "stderr" | "system" | "cmd"; text: string };
export type Problem = { path: string; line: number; column: number; severity: "error" | "warning" | "info"; message: string; source?: string };

export type BottomTab = "terminal" | "problems" | "tests" | "preview";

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
  previewDoc,
  previewKey,
  onRefreshPreview,
  previewLogs,
  serverExec,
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
  testResult: { passed: boolean; output: string; where: string } | null;
  previewDoc: string | null;
  previewKey: number;
  onRefreshPreview: () => void;
  previewLogs: { level: string; text: string }[];
  serverExec: boolean;
}) {
  const [cmd, setCmd] = useState("");
  const [hist, setHist] = useState<string[]>([]);
  const [hi, setHi] = useState(-1);
  const outRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    outRef.current?.scrollTo({ top: outRef.current.scrollHeight });
  }, [lines]);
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
      <div className="flex items-center justify-between border-b border-line px-2" role="tablist" aria-label="Bottom panel">
        <div className="flex">
          {tabs.map(([id, label, Icon, badge]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={clsx("-mb-px flex items-center gap-1.5 border-b-2 px-3 py-1.5 text-xs", tab === id ? "border-accent text-ink" : "border-transparent text-mute hover:text-ink")}>
              <Icon className="h-3.5 w-3.5" /> {label} {badge}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {tab === "terminal" && running && <button className="btn-ghost btn-sm !py-0.5 text-bad" onClick={onStop}><Square className="h-3 w-3" /> Stop</button>}
          {tab === "terminal" && <button className="icon-btn" onClick={onClear} aria-label="Clear terminal" title="Clear"><Eraser className="h-3.5 w-3.5" /></button>}
          {tab === "preview" && <button className="icon-btn" onClick={onRefreshPreview} aria-label="Refresh preview" title="Refresh"><RefreshCw className="h-3.5 w-3.5" /></button>}
        </div>
      </div>

      {tab === "terminal" && (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div ref={outRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-[12.5px] leading-5" aria-live="polite">
              {lines.length === 0 && (
                <div className="text-mute">
                  Hive terminal. Press ▶ Run to run the open file, or type <span className="text-ink">help</span>.
                  {serverExec ? " Commands like pytest, python, node run in an isolated sandbox." : " Code runs in your browser (Python, JavaScript, TypeScript)."}
                </div>
              )}
              {lines.map((l, i) => (
                <div key={i} className={clsx("whitespace-pre-wrap break-words", l.stream === "stderr" && "text-bad", l.stream === "system" && "text-mute", l.stream === "cmd" && "text-accent2")}>
                  {l.text}
                </div>
              ))}
            </div>
            <form className="flex items-center gap-2 border-t border-line px-3 py-1.5" onSubmit={(e) => {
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
          <div className="hidden w-56 shrink-0 flex-col border-l border-line p-2 lg:flex">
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
              <pre className="whitespace-pre-wrap font-mono text-[12px]">{testResult.output}</pre>
            </div>
          )}
        </div>
      )}

      {tab === "preview" && (
        <div className="flex min-h-0 flex-1">
          {previewDoc ? (
            <>
              {/* sandboxed: scripts run, but the page can't reach Hive Code's cookies or origin */}
              <iframe key={previewKey} title="Website preview" className="min-w-0 flex-1 bg-white" sandbox="allow-scripts allow-modals allow-forms" srcDoc={previewDoc} />
              <div className="hidden w-64 shrink-0 overflow-y-auto border-l border-line p-2 font-mono text-[11px] lg:block">
                <div className="mb-1 font-sans text-[11px] text-mute">Page console</div>
                {previewLogs.length === 0 && <div className="text-mute">No console output.</div>}
                {previewLogs.map((l, i) => <div key={i} className={clsx(l.level === "error" && "text-bad", l.level === "warn" && "text-warn")}>{l.text}</div>)}
              </div>
            </>
          ) : (
            <div className="p-4 text-sm text-mute">Open an HTML file (like index.html) to preview the website here. It updates as you type.</div>
          )}
        </div>
      )}
    </div>
  );
}
