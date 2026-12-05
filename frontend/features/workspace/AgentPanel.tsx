"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { SafeDiffEditor } from "@/components/SafeDiffEditor";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  FileMinus,
  FilePen,
  FilePlus,
  FolderPlus,
  History,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  XCircle,
} from "lucide-react";
import { get, post } from "@/lib/api";
import { languageFor, timeAgo } from "@/lib/format";
import type { AgentMode, AgentRun, ProjectRole, ProposalChange } from "@/lib/types";
import { Markdown } from "@/components/Markdown";
import { ErrorBox, Modal, Spinner, useDialogs } from "@/components/ui";
import { ProviderSelect, useProviders } from "@/features/chat/ChatPanel";

const STEPS = [
  ["understanding", "Understand"],
  ["planning", "Plan"],
  ["awaiting_approval", "Approve"],
  ["executing", "Execute"],
  ["verifying", "Verify"],
  ["completed", "Report"],
] as const;
const ACTIVE = new Set(["queued", "understanding", "planning", "executing", "verifying"]);
const ICON: Record<string, React.ElementType> = { create: FilePlus, edit: FilePen, delete: FileMinus, rename: FilePen, mkdir: FolderPlus };

const MODES: { key: AgentMode; label: string; writes: boolean; hint: string; placeholder: string }[] = [
  { key: "ask", label: "Ask", writes: false, hint: "Answers questions about your code. Never changes files.", placeholder: "Ask anything about this project: where is X handled? why does Y happen?" },
  { key: "plan", label: "Plan", writes: false, hint: "Writes a step-by-step plan. Never changes files.", placeholder: "Describe a feature and get a concrete implementation plan." },
  { key: "agent", label: "Agent", writes: true, hint: "Edits across files. You approve every change, then it verifies.", placeholder: "Tell the agent what to build or fix. It plans, shows every change for approval, then runs the tests." },
  { key: "debug", label: "Debug", writes: true, hint: "Starts from your latest real error and proposes a fix for approval.", placeholder: "What's going wrong? The agent also reads your most recent failing run." },
  { key: "architect", label: "Architect", writes: false, hint: "Explains and designs architecture from the real dependency graph.", placeholder: "Ask about the structure: how should I split this into modules?" },
  { key: "review", label: "Review", writes: false, hint: "Reviews code and lists findings by severity. Never changes files.", placeholder: "What should the review focus on? (security, performance, readability…)" },
];

const EXAMPLES = [
  "Explain how this project works and suggest improvements",
  "Add input validation and error handling to the main file",
  "Write tests for the main functions",
  "Fix any bugs you can find",
];

export function AgentPanel({
  projectId,
  role = "owner",
  liveEvent,
  onFilesChanged,
  seedRequest,
}: {
  projectId: string;
  role?: ProjectRole;
  liveEvent: { run_id: string; seq: number } | null;
  onFilesChanged: () => void;
  seedRequest?: string | null;
}) {
  const providers = useProviders();
  const { toast, confirm } = useDialogs();
  const [provider, setProvider] = useState("auto");
  const [mode, setMode] = useState<AgentMode>(role === "viewer" ? "ask" : "agent");
  const modeInfo = MODES.find((m) => m.key === mode)!;
  const [request, setRequest] = useState("");
  const [run, setRun] = useState<AgentRun | null>(null);
  const [runs, setRuns] = useState<{ id: string; request: string; state: string; created_at: string }[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allowCmd, setAllowCmd] = useState(true);
  const [diff, setDiff] = useState<ProposalChange | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const lastState = useRef<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (seedRequest) setRequest(seedRequest);
  }, [seedRequest]);

  const loadRuns = useCallback(() => {
    get<typeof runs>(`/agent/runs?project_id=${projectId}`).then(setRuns).catch(() => undefined);
  }, [projectId]);
  useEffect(loadRuns, [loadRuns]);

  const refresh = useCallback(async (id: string) => {
    const r = await get<AgentRun>(`/agent/runs/${id}`);
    setRun(r);
    if (r.state === "awaiting_approval" && lastState.current !== "awaiting_approval") {
      setSelected(new Set((r.proposal || []).map((c) => c.id)));
    }
    if (lastState.current && lastState.current !== r.state && (r.state === "completed" || r.state === "awaiting_approval")) onFilesChanged();
    if (r.state === "completed" && lastState.current && lastState.current !== "completed") loadRuns();
    lastState.current = r.state;
    return r;
  }, [onFilesChanged, loadRuns]);

  // Live updates come over the project WebSocket; polling is the fallback.
  useEffect(() => {
    if (run && liveEvent && liveEvent.run_id === run.id) refresh(run.id);
  }, [liveEvent, run?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!run || !ACTIVE.has(run.state)) return;
    const t = setInterval(() => refresh(run.id).catch(() => undefined), 2500);
    return () => clearInterval(t);
  }, [run?.id, run?.state, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [run?.events.length]);

  async function start(text = request) {
    if (text.trim().length < 3) return;
    setBusy(true);
    setError(null);
    try {
      const r = await post<AgentRun>("/agent/runs", { project_id: projectId, request: text.trim(), provider, mode });
      lastState.current = null;
      setRun(r);
      setRequest("");
      loadRuns();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!run) return;
    const risky = (run.proposal || []).filter((c) => selected.has(c.id) && c.risks.includes("destructive"));
    if (risky.length && !(await confirm({ title: "Approve destructive changes?", message: `${risky.length} selected change(s) delete or rename files: ${risky.map((r) => r.path).join(", ")}. You can revert afterwards.`, confirmLabel: "Approve", danger: true }))) return;
    setBusy(true);
    try {
      await post(`/agent/runs/${run.id}/approve`, { change_ids: [...selected], allow_command: allowCmd && !!run.test_command });
      lastState.current = "awaiting_approval";
      await refresh(run.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const stepIndex = run ? STEPS.findIndex(([s]) => s === run.state) : -1;
  const report = run?.report;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-line p-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-medium"><Bot className="h-4 w-4 text-accent" /> Hive Agent</h3>
          <button className="btn-ghost btn-sm" onClick={() => setShowHistory(!showHistory)}><History className="h-3.5 w-3.5" /> Sessions</button>
        </div>
        {showHistory ? (
          <ul className="max-h-60 space-y-1 overflow-auto">
            {runs.length === 0 && <li className="text-xs text-mute">No previous agent sessions.</li>}
            {runs.map((r) => (
              <li key={r.id}>
                <button className="w-full rounded px-2 py-1.5 text-left text-xs hover:bg-card2" onClick={() => { lastState.current = null; refresh(r.id); setShowHistory(false); }}>
                  <div className="truncate">{r.request}</div>
                  <div className="text-[10px] text-mute">{r.state.replace("_", " ")} · {timeAgo(r.created_at)}</div>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); start(); }}>
            <div className="mb-2 flex flex-wrap gap-1" role="radiogroup" aria-label="Agent mode">
              {MODES.map((m) => {
                const locked = m.writes && role === "viewer";
                return (
                  <button type="button" key={m.key} role="radio" aria-checked={mode === m.key} disabled={locked}
                    title={locked ? "Viewers can only use read-only modes" : m.hint} onClick={() => setMode(m.key)}
                    className={clsx("rounded-full border px-2 py-0.5 text-[11px]", mode === m.key ? "border-accent bg-accent/15 text-ink" : "border-line text-mute hover:text-ink", locked && "opacity-40")}>
                    {m.label}
                  </button>
                );
              })}
            </div>
            <p className="mb-2 text-[11px] text-mute">{modeInfo.hint}</p>
            <textarea
              className="input min-h-20 text-sm"
              placeholder={modeInfo.placeholder}
              value={request}
              onChange={(e) => setRequest(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) start(); }}
              aria-label="Agent request"
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <ProviderSelect value={provider} onChange={setProvider} providers={providers} />
              <button className="btn-primary btn-sm" disabled={busy || request.trim().length < 3 || (!!run && ACTIVE.has(run.state))}>
                {busy ? <Spinner className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />} {mode === "agent" ? "Start agent" : `Start ${modeInfo.label.toLowerCase()}`}
              </button>
            </div>
            {!run && mode === "agent" && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {EXAMPLES.map((x) => <button type="button" key={x} className="chip hover:text-ink" onClick={() => setRequest(x)}>{x}</button>)}
              </div>
            )}
          </form>
        )}
        <ErrorBox message={error} className="mt-2" />
      </div>

      {run && (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 text-sm">
          <div className="mb-3 rounded-lg border border-line bg-bg2 p-2.5">
            <div className="flex items-center gap-2 text-xs text-mute">
              Request
              <span className="chip !py-0 capitalize">{run.mode || "agent"}{run.writes_allowed === false ? " · read-only" : ""}</span>
              {run.parent_run_id && <span className="chip !py-0">retry</span>}
              {typeof run.steps_used === "number" && run.steps_used > 0 && <span className="ml-auto">{run.steps_used} AI steps</span>}
            </div>
            <div className="mt-0.5">{run.request}</div>
          </div>

          {/* State stepper */}
          <ol className="mb-3 flex items-center gap-1 text-[11px]" aria-label="Agent progress">
            {STEPS.map(([s, label], i) => {
              const done = run.state === "completed" || (stepIndex >= 0 && i < stepIndex);
              const current = run.state === s;
              return (
                <li key={s} className="flex items-center gap-1">
                  <span className={clsx("flex items-center gap-1 rounded-full px-2 py-0.5", current ? "bg-accent/20 text-ink" : done ? "text-ok" : "text-mute")}>
                    {done ? <Check className="h-3 w-3" /> : current && ACTIVE.has(s) ? <Loader2 className="h-3 w-3 animate-spin" /> : <CircleDot className="h-3 w-3" />}
                    {label}
                  </span>
                  {i < STEPS.length - 1 && <ChevronRight className="h-3 w-3 text-line" />}
                </li>
              );
            })}
          </ol>

          {run.state === "failed" && <ErrorBox message={run.error} className="mb-3" />}
          {run.state === "cancelled" && <p className="mb-3 text-xs text-mute">This run was cancelled.</p>}

          {run.paused && ACTIVE.has(run.state) && (
            <div className="mb-3 rounded-md border border-warn/40 bg-warn/10 px-2 py-1.5 text-xs text-warn" role="status">
              Paused. The agent stops before its next AI step until you resume (it cancels itself after 30 minutes).
            </div>
          )}
          {ACTIVE.has(run.state) && (
            <div className="mb-3 flex flex-wrap gap-2">
              {["queued", "understanding", "planning"].includes(run.state) && (run.paused ? (
                <button className="btn-secondary btn-sm" onClick={async () => { try { await post(`/agent/runs/${run.id}/resume`); refresh(run.id); } catch (e) { toast((e as Error).message, "bad"); } }}>
                  <Play className="h-3.5 w-3.5" /> Resume
                </button>
              ) : (
                <button className="btn-secondary btn-sm" onClick={async () => { try { await post(`/agent/runs/${run.id}/pause`); refresh(run.id); } catch (e) { toast((e as Error).message, "bad"); } }}>
                  <Pause className="h-3.5 w-3.5" /> Pause
                </button>
              ))}
              <button className="btn-secondary btn-sm" onClick={async () => { await post(`/agent/runs/${run.id}/cancel`); refresh(run.id); }}>
                <Square className="h-3.5 w-3.5" /> Stop
              </button>
            </div>
          )}
          {["failed", "cancelled", "completed"].includes(run.state) && (
            <button className="btn-ghost btn-sm mb-3" disabled={busy} onClick={async () => {
              setBusy(true);
              try { const r = await post<AgentRun>(`/agent/runs/${run.id}/retry`); lastState.current = null; setRun(r); loadRuns(); }
              catch (e) { setError((e as Error).message); }
              finally { setBusy(false); }
            }}><RefreshCw className="h-3.5 w-3.5" /> Retry this request</button>
          )}

          {run.plan && run.plan.length > 0 && (
            <div className="mb-3">
              <div className="mb-1 text-xs font-medium text-mute">Plan</div>
              {report?.summary && <p className="mb-1.5">{report.summary}</p>}
              <ol className="list-decimal space-y-0.5 pl-5 text-[13px] text-mute">{run.plan.map((p, i) => <li key={i}>{p}</li>)}</ol>
            </div>
          )}

          {run.state === "awaiting_approval" && run.proposal && (
            <div className="mb-3 rounded-lg border border-accent/40 bg-accent/5 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-medium">Proposed changes ({run.proposal.length})</span>
                <button className="text-xs text-accent2" onClick={() => setSelected(selected.size === run.proposal!.length ? new Set() : new Set(run.proposal!.map((c) => c.id)))}>
                  {selected.size === run.proposal.length ? "Select none" : "Select all"}
                </button>
              </div>
              <ul className="space-y-1.5">
                {run.proposal.map((c) => {
                  const Icon = ICON[c.action] || FilePen;
                  return (
                    <li key={c.id} className="rounded-md border border-line bg-bg2 p-2">
                      <div className="flex items-center gap-2">
                        <input type="checkbox" className="accent-accent" checked={selected.has(c.id)} aria-label={`Approve ${c.action} ${c.path}`}
                          onChange={(e) => setSelected((s) => { const x = new Set(s); if (e.target.checked) x.add(c.id); else x.delete(c.id); return x; })} />
                        <Icon className={clsx("h-3.5 w-3.5 shrink-0", c.action === "delete" ? "text-bad" : c.action === "create" ? "text-ok" : "text-accent2")} />
                        <span className="min-w-0 flex-1 truncate font-mono text-xs">{c.path}{c.new_path ? ` → ${c.new_path}` : ""}</span>
                        {(c.action === "edit" || c.action === "create" || c.action === "delete") && (
                          <button className="text-xs text-accent2 hover:underline" onClick={() => setDiff(c)}>Diff</button>
                        )}
                      </div>
                      {c.reason && <p className="mt-1 pl-6 text-xs text-mute">{c.reason}</p>}
                      {c.risks.length > 0 && (
                        <div className="mt-1 flex gap-1 pl-6">
                          {c.risks.map((r) => <span key={r} className="chip !border-warn/40 !text-warn"><AlertTriangle className="h-3 w-3" />{r === "destructive" ? "deletes/moves files" : "changes dependencies"}</span>)}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {run.test_command && (
                <label className="mt-2 flex items-center gap-2 text-xs">
                  <input type="checkbox" className="accent-accent" checked={allowCmd} onChange={(e) => setAllowCmd(e.target.checked)} />
                  Also run <code className="rounded bg-bg2 px-1">{run.test_command}</code> in the isolated sandbox to verify
                </label>
              )}
              <div className="mt-3 flex gap-2">
                <button className="btn-primary btn-sm" onClick={approve} disabled={busy || selected.size === 0}><Check className="h-3.5 w-3.5" /> Approve {selected.size} & apply</button>
                <button className="btn-secondary btn-sm" onClick={async () => { await post(`/agent/runs/${run.id}/reject`); refresh(run.id); }}>Reject</button>
              </div>
            </div>
          )}

          {run.state === "completed" && report && (
            <div className="mb-3 rounded-lg border border-ok/30 bg-ok/5 p-3">
              <div className="mb-1.5 flex items-center gap-2 font-medium"><CheckCircle2 className="h-4 w-4 text-ok" /> Report</div>
              {report.summary && <p className="mb-2 text-[13px]">{report.summary}</p>}
              {report.answer && <div className="mb-2 max-h-[50vh] overflow-y-auto text-[13px]"><Markdown text={report.answer} /></div>}
              {report.read_only && <p className="mb-1 text-[11px] text-mute">Read-only mode: no files were changed.</p>}
              <ul className="space-y-0.5 text-xs">
                {!!report.created?.length && <li><span className="text-ok">Created:</span> {report.created.join(", ")}</li>}
                {!!report.modified?.length && <li><span className="text-accent2">Modified:</span> {report.modified.join(", ")}</li>}
                {!!report.deleted?.length && <li><span className="text-bad">Deleted:</span> {report.deleted.join(", ")}</li>}
                {!!report.renamed?.length && <li>Renamed: {report.renamed.join(", ")}</li>}
                {!!report.skipped?.length && <li className="text-mute">Not approved: {report.skipped.join(", ")}</li>}
                {!report.read_only && <li>
                  Tests:{" "}
                  {!report.tests ? <span className="text-mute">none run</span>
                    : report.tests.skipped ? <span className="text-mute">skipped ({report.tests.reason})</span>
                    : report.tests.error ? <span className="text-bad">{report.tests.error}</span>
                    : report.tests.exit_code === 0 ? <span className="text-ok">passed ({report.tests.command})</span>
                    : <span className="text-bad">failed ({report.tests.command})</span>}
                </li>}
              </ul>
              {report.tests?.stdout && <pre className="mt-2 max-h-40 overflow-auto rounded bg-bg2 p-2 font-mono text-[11px]">{report.tests.stdout}{report.tests.stderr}</pre>}
              {!!report.remaining_problems?.length && (
                <div className="mt-2 rounded border border-warn/30 bg-warn/5 p-2 text-xs">
                  <div className="font-medium text-warn">Remaining problems</div>
                  <ul className="mt-1 list-disc pl-4 text-mute">{report.remaining_problems.map((p) => <li key={p}>{p}</li>)}</ul>
                  <button className="btn-secondary btn-sm mt-2" onClick={() => start(`Fix these remaining problems:\n${report.remaining_problems!.join("\n")}`)}>Ask the agent to fix them</button>
                </div>
              )}
              {(report.created?.length || report.modified?.length || report.deleted?.length || report.renamed?.length) ? (
                <button className="btn-ghost btn-sm mt-2" onClick={async () => {
                  if (!(await confirm({ title: "Revert this agent run?", message: "All files the agent created, edited, deleted or renamed in this run go back to how they were.", confirmLabel: "Revert" }))) return;
                  try { const r = await post<{ reverted: number }>(`/agent/runs/${run.id}/revert`); toast(`Reverted ${r.reverted} change(s)`); onFilesChanged(); refresh(run.id); }
                  catch (e) { toast((e as Error).message, "bad"); }
                }}><RotateCcw className="h-3.5 w-3.5" /> Revert all changes</button>
              ) : null}
            </div>
          )}

          <div className="mb-1 text-xs font-medium text-mute">Activity</div>
          <div ref={logRef} className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-line bg-bg2 p-2 font-mono text-[11px]">
            {run.events.map((e, i) => (
              <div key={i} className={clsx(e.kind === "error" && "text-bad", e.kind === "warning" && "text-warn", e.kind === "change" && "text-ok", e.kind === "state" && "text-accent2")}>
                <span className="text-mute">{new Date(e.ts).toLocaleTimeString()} </span>{e.message}
              </div>
            ))}
            {ACTIVE.has(run.state) && <div className="flex items-center gap-1 text-mute"><Loader2 className="h-3 w-3 animate-spin" /> working…</div>}
          </div>
          {run.tool_calls && run.tool_calls.length > 0 && (
            <details className="mt-2 text-xs text-mute">
              <summary className="cursor-pointer">Tool calls ({run.tool_calls.length}) · {run.provider} {run.model}</summary>
              <ul className="mt-1 space-y-0.5 font-mono text-[11px]">
                {run.tool_calls.map((t, i) => <li key={i} className={t.ok ? "" : "text-bad"}>{t.ok ? "✓" : "✗"} {t.tool} — {t.summary.slice(0, 80)} ({t.duration_ms}ms)</li>)}
              </ul>
            </details>
          )}
        </div>
      )}

      <Modal open={!!diff} onClose={() => setDiff(null)} title={diff ? `${diff.action}: ${diff.path}` : ""} wide>
        {diff && (
          <div className="h-[60vh] overflow-hidden rounded-lg border border-line">
            <SafeDiffEditor
              original={diff.before ?? ""}
              modified={diff.after ?? ""}
              language={languageFor(diff.path)}
              theme="hive-dark"
              options={{ readOnly: true, renderSideBySide: true, minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false }}
            />
          </div>
        )}
        <div className="mt-3 flex justify-end"><button className="btn-secondary" onClick={() => setDiff(null)}><XCircle className="h-4 w-4" /> Close</button></div>
      </Modal>
    </div>
  );
}
