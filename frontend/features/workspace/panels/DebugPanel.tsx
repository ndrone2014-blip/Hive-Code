"use client";

import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import {
  AlertCircle, Bug, CheckCircle2, ChevronFirst, ChevronLast, CircleDot, Clock, CornerDownRight, CornerRightUp, FlaskConical,
  Play, SkipBack, SkipForward, StepForward, XCircle,
} from "lucide-react";
import { get, post } from "@/lib/api";
import type { ExecRunInfo, ParsedError } from "@/lib/types";
import { useDialogs } from "@/components/ui";
import { Markdown } from "@/components/Markdown";
import { runInBrowser, type TraceResult } from "../runner";
import { Empty, Err, PanelHeader, Section, timeAgo, useLoad } from "./common";

export function DebugPanel({ projectId, activePath, collectPython, stdin, breakpoints, onHighlight, onOpen, refreshKey }: {
  projectId: string;
  activePath: string | null;
  collectPython: () => Promise<Record<string, string>>;
  stdin: string;
  breakpoints: string[];
  onHighlight: (path: string | null, line: number) => void;
  onOpen: (path: string, line?: number) => void;
  refreshKey: number;
}) {
  const { toast } = useDialogs();
  const runs = useLoad(() => get<ExecRunInfo[]>(`/projects/${projectId}/runs?limit=25`), [projectId, refreshKey]);
  const [selected, setSelected] = useState<ExecRunInfo | null>(null);
  const [explain, setExplain] = useState<{ key: string; text: string | null } | null>(null);
  const [trace, setTrace] = useState<TraceResult | null>(null);
  const [tracing, setTracing] = useState(false);
  const [pos, setPos] = useState(0);
  const [entry, setEntry] = useState<string | null>(null);

  useEffect(() => { if (runs.data && !selected) setSelected(runs.data[0] || null); }, [runs.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const step = trace?.steps[pos];
  useEffect(() => {
    if (step) onHighlight(step.f, step.l);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onHighlight(null, 0), []); // eslint-disable-line react-hooks/exhaustive-deps

  const bpSet = useMemo(() => new Set(breakpoints), [breakpoints]);

  async function record() {
    const target = activePath && activePath.endsWith(".py") ? activePath : entry;
    if (!target) return toast("Open a Python (.py) file to debug it.", "info");
    setEntry(target);
    setTracing(true);
    setTrace(null);
    try {
      const files = await collectPython();
      let result: TraceResult | null = null;
      let stderr = "";
      const { promise } = runInBrowser(target, files, (ev) => { if (ev.stream === "stderr") stderr += ev.text; }, { mode: "trace", stdin, timeoutMs: 30000, maxSteps: 4000, onTrace: (t) => { result = t; } });
      const r = await promise;
      if (!result) {
        toast(r.timedOut ? "The program ran too long to record (30s)." : `Recording failed${stderr ? `: ${stderr.trim().split("\n").pop()}` : "."}`, "bad");
        return;
      }
      const t = result as TraceResult;
      setTrace(t);
      const firstBp = t.steps.findIndex((s) => bpSet.has(`${s.f}:${s.l}`));
      setPos(firstBp >= 0 ? firstBp : 0);
      if (!t.steps.length) toast("Nothing was recorded. Does the file run any code?", "info");
    } finally {
      setTracing(false);
    }
  }

  const go = (i: number) => trace && setPos(Math.max(0, Math.min(trace.steps.length - 1, i)));
  const find = (from: number, dir: 1 | -1, pred: (i: number) => boolean) => {
    if (!trace) return;
    for (let i = from + dir; i >= 0 && i < trace.steps.length; i += dir) if (pred(i)) return go(i);
    go(dir === 1 ? trace.steps.length - 1 : 0);
  };
  const cont = (dir: 1 | -1) => find(pos, dir, (i) => bpSet.has(`${trace!.steps[i].f}:${trace!.steps[i].l}`));
  const stepOver = () => step && find(pos, 1, (i) => trace!.steps[i].d <= step.d && trace!.steps[i].e === "line");
  const stepOut = () => step && find(pos, 1, (i) => trace!.steps[i].d < step.d);

  async function explainError(key: string, err: ParsedError, run: ExecRunInfo) {
    setExplain({ key, text: null });
    try {
      const r = await post<{ output: string }>("/ai/tools/run", {
        tool: "error", project_id: projectId,
        input: `Command: ${run.command}\nError: ${err.type}: ${err.message}\nLocation: ${err.path || "?"}:${err.line || "?"}\n\nOutput:\n${(run.stderr || run.stdout).slice(-4000)}`,
      });
      setExplain({ key, text: r.output });
    } catch (e) {
      setExplain({ key, text: `⚠️ ${(e as Error).message}` });
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Run & debug" onRefresh={runs.reload} loading={runs.loading} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section title="Time-travel debugger (Python)" right={<Bug className="h-3 w-3 text-mute" />}>
          <p className="mb-1.5 text-[11px] leading-4 text-mute">
            Records every line your program runs (in your browser), then lets you step forwards <i>and backwards</i> with real variable values. Click the editor margin to set breakpoints.
          </p>
          <button className="btn-primary btn-sm w-full" onClick={record} disabled={tracing}>
            <CircleDot className="h-3.5 w-3.5" /> {tracing ? "Recording…" : `Record ${activePath?.endsWith(".py") ? activePath.split("/").pop() : entry ? entry.split("/").pop() : "a run"}`}
          </button>
          {trace && step && (
            <div className="mt-2">
              <div className="flex items-center justify-between gap-0.5">
                <button className="icon-btn" title="First step" aria-label="First step" onClick={() => go(0)}><ChevronFirst className="h-4 w-4" /></button>
                <button className="icon-btn" title="Back to previous breakpoint" aria-label="Reverse continue" onClick={() => cont(-1)}><SkipBack className="h-4 w-4" /></button>
                <button className="icon-btn" title="Step back" aria-label="Step back" onClick={() => go(pos - 1)}><StepForward className="h-4 w-4 rotate-180" /></button>
                <button className="icon-btn" title="Step into" aria-label="Step into" onClick={() => go(pos + 1)}><StepForward className="h-4 w-4" /></button>
                <button className="icon-btn" title="Step over" aria-label="Step over" onClick={stepOver}><CornerDownRight className="h-4 w-4" /></button>
                <button className="icon-btn" title="Step out" aria-label="Step out" onClick={stepOut}><CornerRightUp className="h-4 w-4" /></button>
                <button className="icon-btn" title="Continue to next breakpoint" aria-label="Continue" onClick={() => cont(1)}><SkipForward className="h-4 w-4" /></button>
                <button className="icon-btn" title="Last step" aria-label="Last step" onClick={() => go(trace.steps.length - 1)}><ChevronLast className="h-4 w-4" /></button>
              </div>
              <input type="range" className="w-full accent-[var(--color-accent)]" min={0} max={trace.steps.length - 1} value={pos} onChange={(e) => go(Number(e.target.value))} aria-label="Timeline" />
              <div className="flex justify-between text-[10.5px] text-mute">
                <span>Step {pos + 1} / {trace.steps.length}{trace.truncated ? " (recording limit reached)" : ""}</span>
                <button className="font-mono hover:text-ink" onClick={() => onOpen(step.f, step.l)}>{step.f}:{step.l}</button>
              </div>
              <div className="mt-1 rounded border border-line bg-bg p-1.5 text-[11px]">
                <div className="mb-1 text-mute">in <span className="font-mono text-ink">{step.fn}()</span> · depth {step.d}{step.e === "return" ? ` · returns ${step.r}` : ""}</div>
                {step.x && <div className="mb-1 text-bad">raised {step.x}</div>}
                <table className="w-full font-mono text-[11px]">
                  <tbody>
                    {Object.entries(step.v).map(([k, v]) => {
                      const prev = pos > 0 ? trace.steps[pos - 1].v[k] : undefined;
                      return (
                        <tr key={k} className={clsx(prev !== undefined && prev !== v && trace.steps[pos - 1].fn === step.fn && "bg-accent/15")}>
                          <td className="pr-2 align-top text-accent2">{k}</td><td className="break-all">{v}</td>
                        </tr>
                      );
                    })}
                    {Object.keys(step.v).length === 0 && <tr><td className="text-mute">no variables yet</td></tr>}
                  </tbody>
                </table>
              </div>
              <div className="mt-1 text-[10.5px] text-mute">Output so far</div>
              <pre className="max-h-24 overflow-auto whitespace-pre-wrap rounded border border-line bg-bg p-1.5 font-mono text-[11px]">{trace.output.slice(0, step.o) || " "}</pre>
              {trace.error && <p className="mt-1 text-[11px] text-bad">Program ended with {trace.error}</p>}
            </div>
          )}
        </Section>

        <Section title="Recent runs & tests">
          <Err message={runs.error} />
          {runs.data && runs.data.length === 0 && <Empty>No runs yet. Press Run or run your tests; results, exit codes and errors appear here.</Empty>}
          <ul className="space-y-0.5">
            {runs.data?.map((r) => {
              const ok = r.exit_code === 0 && !r.timed_out;
              return (
                <li key={r.id}>
                  <button className={clsx("flex w-full items-center gap-1.5 rounded px-1 py-1 text-left text-xs hover:bg-card2", selected?.id === r.id && "bg-card2")} onClick={() => setSelected(r)}>
                    {r.kind === "test" ? <FlaskConical className={clsx("h-3.5 w-3.5 shrink-0", ok ? "text-ok" : "text-bad")} /> : ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-ok" /> : <XCircle className="h-3.5 w-3.5 shrink-0 text-bad" />}
                    <span className="min-w-0 flex-1 truncate font-mono">{r.command}</span>
                    <span className="shrink-0 text-[10.5px] text-mute">{r.timed_out ? "timeout" : `exit ${r.exit_code ?? "?"}`} · {timeAgo(r.created_at)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Section>

        {selected && (
          <Section title="Details">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-mute">
              <span className="chip">{selected.where === "browser" ? "in your browser" : "server sandbox"}</span>
              <span><Clock className="mr-0.5 inline h-3 w-3" />{(selected.duration_ms / 1000).toFixed(2)}s</span>
              <span>exit code {selected.exit_code ?? "none"}</span>
            </div>
            {selected.tests && (
              <div className="mt-2 grid grid-cols-4 gap-1 text-center text-[11px]">
                {([["Passed", selected.tests.passed, "text-ok"], ["Failed", selected.tests.failed, "text-bad"], ["Skipped", selected.tests.skipped, "text-warn"], ["Time", selected.tests.duration_s !== null ? `${selected.tests.duration_s}s` : null, "text-ink"]] as const).map(([l, v, c]) => (
                  <div key={l} className="rounded border border-line bg-bg py-1"><div className={clsx("text-sm font-semibold", c)}>{v ?? "?"}</div><div className="text-mute">{l}</div></div>
                ))}
              </div>
            )}
            {selected.tests && selected.tests.passed === null && <p className="mt-1 text-[10.5px] text-mute">The test runner didn&apos;t print a summary Hive Code recognises, so counts are unknown (exit code {selected.exit_code}).</p>}
            {selected.tests?.failures?.length ? (
              <ul className="mt-2 space-y-0.5 text-[11px]">
                {selected.tests.failures.map((f, i) => (
                  <li key={i} className="flex gap-1 text-bad"><XCircle className="mt-0.5 h-3 w-3 shrink-0" /><button className="text-left hover:underline" onClick={() => f.path && onOpen(f.path, f.line)}>{f.name}{f.message ? `: ${f.message}` : ""}</button></li>
                ))}
              </ul>
            ) : null}
            {(selected.errors || []).map((err, i) => {
              const key = `${selected.id}:${i}`;
              return (
                <div key={key} className="mt-2 rounded border border-bad/30 bg-bad/5 p-1.5 text-[11.5px]">
                  <div className="flex items-start gap-1"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-bad" /><span><b>{err.type}</b>: {err.message}</span></div>
                  <div className="mt-0.5 flex flex-wrap gap-1 text-[10.5px] text-mute"><span className="chip">{err.category}</span>{err.path && <button className="font-mono hover:text-ink" onClick={() => onOpen(err.path!, err.line || undefined)}>{err.path}:{err.line}</button>}</div>
                  {err.hint && <p className="mt-1 text-mute"><span className="font-medium text-accent2">Hint:</span> {err.hint}</p>}
                  {err.frames && err.frames.length > 1 && (
                    <details className="mt-1"><summary className="cursor-pointer text-[10.5px] text-mute">Stack trace ({err.frames.length} frames)</summary>
                      <ul className="mt-0.5 font-mono text-[10.5px]">{err.frames.map((f, j) => <li key={j}><button className="hover:text-ink" onClick={() => onOpen(f.path, f.line)}>{f.path}:{f.line}{f.function ? ` in ${f.function}` : ""}</button></li>)}</ul>
                    </details>
                  )}
                  {explain?.key === key ? (
                    <div className="mt-1 border-t border-line pt-1">{explain.text ? <Markdown text={explain.text} /> : <span className="text-mute">Thinking…</span>}</div>
                  ) : <button className="btn-ghost btn-sm mt-1 !px-1" onClick={() => explainError(key, err, selected)}><Play className="h-3 w-3" /> Explain & fix with AI</button>}
                </div>
              );
            })}
            {(selected.stdout || selected.stderr) && (
              <details className="mt-2"><summary className="cursor-pointer text-[11px] text-mute">Output</summary>
                <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded border border-line bg-bg p-1.5 font-mono text-[10.5px]">{selected.stdout}{selected.stderr && <span className="text-bad">{selected.stderr}</span>}</pre>
              </details>
            )}
          </Section>
        )}
      </div>
    </div>
  );
}
