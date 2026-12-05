"use client";

import { useState } from "react";
import clsx from "clsx";
import { Boxes, Check, HeartPulse, Loader2, Maximize2, RefreshCw, ScanSearch, Sparkles, X } from "lucide-react";
import { get, post } from "@/lib/api";
import type { ProjectRole } from "@/lib/types";
import { Modal, useDialogs } from "@/components/ui";
import { Markdown } from "@/components/Markdown";
import { Mermaid } from "@/components/Mermaid";
import { Empty, Err, PanelHeader, Section, timeAgo, useLoad } from "./common";

type Arch = {
  summary: string; frameworks: string[]; languages: Record<string, number>; entry_points: string[]; config_files: string[];
  hubs: { path: string; imported_by: number }[] | string[]; endpoints: { method: string; path: string; file: string; line: number }[];
  models: { name: string; table: string }[]; diagrams: { dependencies: string; database: string; api: string };
  stats: { files: number; symbols: number; edges: number };
};
type Health = {
  score: number; lint: { errors: number; warnings: number; files: { path: string; errors: number; warnings: number; first: string }[] };
  large_files: { path: string; size: number; lines: number }[]; duplicates: { locations: { path: string; line: number }[]; lines: number }[];
  dependency_warnings: string[]; performance: { path: string; line: number; message: string }[];
  tests: { passed: boolean; command: string; at: string } | null; recommendations: string[];
};
type Finding = {
  id: string; severity: "critical" | "high" | "medium" | "low" | "info"; category: string; file: string; line: number; title: string;
  explanation: string; suggestion: string; confidence: number; fix: { find: string; replace: string } | null; status: "open" | "applied" | "dismissed";
};
type Review = { id: string; summary: string; findings: Finding[]; scope: string[]; provider: string; model: string; created_at: string };

const SEV: Record<string, string> = { critical: "bg-bad text-onaccent", high: "bg-bad/25 text-bad", medium: "bg-warn/20 text-warn", low: "bg-accent2/20 text-accent2", info: "bg-card2 text-mute" };

export function InsightsPanel({ projectId, role, activePath, onOpen, onFilesChanged }: {
  projectId: string; role: ProjectRole; activePath: string | null; onOpen: (path: string, line?: number) => void; onFilesChanged: () => void;
}) {
  const { toast } = useDialogs();
  const [tab, setTab] = useState<"architecture" | "health" | "review">("architecture");
  const arch = useLoad(() => (tab === "architecture" ? get<Arch>(`/projects/${projectId}/architecture`) : Promise.resolve(null)), [projectId, tab]);
  const health = useLoad(() => (tab === "health" ? get<Health>(`/projects/${projectId}/health`) : Promise.resolve(null)), [projectId, tab]);
  const reviews = useLoad(() => (tab === "review" ? get<Review[]>(`/projects/${projectId}/reviews`) : Promise.resolve(null)), [projectId, tab]);
  const [diagram, setDiagram] = useState<"dependencies" | "api" | "database">("dependencies");
  const [big, setBig] = useState(false);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<"file" | "project">("file");
  const [focus, setFocus] = useState("");

  async function ask() {
    setBusy(true);
    setAnswer(null);
    try { const r = await post<{ answer: string }>(`/projects/${projectId}/architecture/ask`, { question }); setAnswer(r.answer); }
    catch (e) { toast((e as Error).message, "bad"); }
    finally { setBusy(false); }
  }

  async function runReview() {
    setBusy(true);
    try {
      const r = await post<Review>(`/projects/${projectId}/review`, { paths: scope === "file" && activePath ? [activePath] : [], focus });
      reviews.setData((list) => [r, ...(list || [])]);
    } catch (e) { toast((e as Error).message, "bad"); }
    finally { setBusy(false); }
  }

  async function findingAction(rv: Review, f: Finding, action: "apply" | "dismiss" | "reopen") {
    try {
      const r = await post<Review>(`/projects/${projectId}/reviews/${rv.id}/findings/${f.id}`, { action });
      reviews.setData((list) => (list || []).map((x) => (x.id === r.id ? r : x)));
      if (action === "apply") { toast("Fix applied (undo it from History)"); onFilesChanged(); }
    } catch (e) { toast((e as Error).message, "bad"); }
  }

  const a = arch.data;
  const h = health.data;
  const code = a ? a.diagrams[diagram] : "";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Project insights" onRefresh={() => (tab === "architecture" ? arch.reload() : tab === "health" ? health.reload() : reviews.reload())} loading={arch.loading || health.loading} />
      <div className="flex border-b border-line text-[11px]" role="tablist">
        {([["architecture", "Architect", Boxes], ["health", "Health", HeartPulse], ["review", "Review", ScanSearch]] as const).map(([k, l, I]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={clsx("-mb-px flex flex-1 items-center justify-center gap-1 border-b-2 py-1.5", tab === k ? "border-accent text-ink" : "border-transparent text-mute hover:text-ink")}><I className="h-3 w-3" />{l}</button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "architecture" && (
          <>
            <Err message={arch.error} />
            {a && (
              <>
                <Section title="Overview">
                  <p className="text-[11.5px] leading-4 text-mute">{a.summary}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1">{a.frameworks.map((f) => <span key={f} className="chip">{f}</span>)}</div>
                  <p className="mt-1 text-[10.5px] text-mute">{a.stats.files} files · {a.stats.symbols} symbols · {a.stats.edges} import links</p>
                  {a.entry_points.length > 0 && <p className="mt-1 text-[11px]">Entry: {a.entry_points.slice(0, 4).map((e) => <button key={e} className="mr-1 font-mono text-accent2 hover:underline" onClick={() => onOpen(e)}>{e}</button>)}</p>}
                </Section>
                <Section title="Diagram" right={<button className="icon-btn !h-5 !w-5" aria-label="Enlarge diagram" onClick={() => setBig(true)}><Maximize2 className="h-3 w-3" /></button>}>
                  <div className="mb-1.5 flex gap-1 text-[11px]">
                    {(["dependencies", "api", "database"] as const).map((k) => <button key={k} className={clsx("rounded px-1.5 py-0.5", diagram === k ? "bg-card2 text-ink" : "text-mute")} onClick={() => setDiagram(k)}>{k === "dependencies" ? "Modules" : k === "api" ? `API (${a.endpoints.length})` : `Data (${a.models.length})`}</button>)}
                  </div>
                  {code ? <Mermaid code={code} className="rounded border border-line bg-bg p-1" /> : <Empty>Nothing to draw yet for this view.</Empty>}
                  <p className="mt-1 text-[10px] text-mute">Drawn from your real imports, routes and models, not guessed by AI.</p>
                </Section>
                <Section title="Ask the architect">
                  <textarea className="input min-h-[48px] text-xs" placeholder="How should I split this into modules? Where should auth live?" value={question} onChange={(e) => setQuestion(e.target.value)} />
                  <button className="btn-primary btn-sm mt-1 w-full" disabled={busy || question.trim().length < 3} onClick={ask}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} Ask</button>
                  {answer && <div className="mt-2 text-xs"><Markdown text={answer} /></div>}
                </Section>
              </>
            )}
            <Modal open={big} onClose={() => setBig(false)} title={`Architecture: ${diagram}`} wide>
              {code && <Mermaid code={code} className="max-h-[75vh] overflow-auto" />}
            </Modal>
          </>
        )}

        {tab === "health" && (
          <>
            <Err message={health.error} />
            {h && (
              <>
                <Section title="Score">
                  <div className="flex items-center gap-3">
                    <div className={clsx("text-3xl font-bold", h.score >= 80 ? "text-ok" : h.score >= 50 ? "text-warn" : "text-bad")}>{h.score}</div>
                    <div className="text-[11px] text-mute">{h.lint.errors} errors · {h.lint.warnings} warnings · {h.duplicates.length} duplicate blocks · {h.large_files.length} large files<br />
                      {h.tests ? (h.tests.passed ? <span className="text-ok">Last tests passed</span> : <span className="text-bad">Last tests failed</span>) : "No test run yet"}</div>
                  </div>
                  <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11.5px]">{h.recommendations.map((r) => <li key={r}>{r}</li>)}</ul>
                </Section>
                {h.lint.files.length > 0 && <Section title="Problems by file"><ul>{h.lint.files.map((f) => <li key={f.path}><button className="w-full truncate rounded px-1 py-0.5 text-left text-[11.5px] hover:bg-card2" onClick={() => onOpen(f.path, Number(f.first.split(":")[0]) || undefined)}><span className="font-mono">{f.path}</span> <span className="text-bad">{f.errors}</span>/<span className="text-warn">{f.warnings}</span> <span className="text-mute">{f.first}</span></button></li>)}</ul></Section>}
                {h.duplicates.length > 0 && <Section title="Duplicate code"><ul className="space-y-0.5 text-[11px]">{h.duplicates.slice(0, 10).map((d, i) => <li key={i} className="text-mute">{d.lines}+ identical lines at {d.locations.map((l) => <button key={l.path + l.line} className="mr-1 font-mono text-ink hover:underline" onClick={() => onOpen(l.path, l.line)}>{l.path}:{l.line}</button>)}</li>)}</ul></Section>}
                {h.performance.length > 0 && <Section title="Performance"><ul>{h.performance.map((p, i) => <li key={i}><button className="text-left text-[11px] hover:underline" onClick={() => onOpen(p.path, p.line)}><span className="font-mono">{p.path}:{p.line}</span> {p.message}</button></li>)}</ul></Section>}
                {h.dependency_warnings.length > 0 && <Section title="Dependencies"><ul className="list-disc pl-4 text-[11px]">{h.dependency_warnings.map((w) => <li key={w}>{w}</li>)}</ul></Section>}
              </>
            )}
          </>
        )}

        {tab === "review" && (
          <>
            <Section title="AI code review">
              <div className="flex gap-1 text-[11px]">
                <button className={clsx("flex-1 rounded border px-1.5 py-1", scope === "file" ? "border-accent text-ink" : "border-line text-mute")} onClick={() => setScope("file")} disabled={!activePath}>This file</button>
                <button className={clsx("flex-1 rounded border px-1.5 py-1", scope === "project" ? "border-accent text-ink" : "border-line text-mute")} onClick={() => setScope("project")}>Most relevant files</button>
              </div>
              <input className="input mt-1 !py-1 text-xs" placeholder="Focus (optional): security, performance…" value={focus} onChange={(e) => setFocus(e.target.value)} />
              <button className="btn-primary btn-sm mt-1 w-full" disabled={busy} onClick={runReview}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />} Review {scope === "file" && activePath ? activePath.split("/").pop() : "project"}</button>
              <p className="mt-1 text-[10.5px] text-mute">Findings are suggestions. Nothing changes until you apply a fix yourself, one at a time.</p>
            </Section>
            <Err message={reviews.error} />
            {reviews.data?.map((rv) => (
              <Section key={rv.id} title={`${timeAgo(rv.created_at)} · ${rv.findings.length} findings`}>
                {rv.summary && <p className="mb-1 text-[11.5px] text-mute">{rv.summary}</p>}
                <ul className="space-y-1.5">
                  {rv.findings.map((f) => (
                    <li key={f.id} className={clsx("rounded border border-line bg-bg p-1.5 text-[11.5px]", f.status !== "open" && "opacity-60")}>
                      <div className="flex items-start gap-1.5">
                        <span className={clsx("rounded px-1 text-[10px] font-semibold uppercase", SEV[f.severity])}>{f.severity}</span>
                        <span className="flex-1 font-medium">{f.title}</span>
                        <span className="text-[10px] text-mute" title="Model confidence">{Math.round(f.confidence * 100)}%</span>
                      </div>
                      <button className="mt-0.5 font-mono text-[10.5px] text-accent2 hover:underline" onClick={() => onOpen(f.file, f.line)}>{f.file}:{f.line}</button> <span className="chip !py-0 text-[10px]">{f.category}</span>
                      <p className="mt-1">{f.explanation}</p>
                      {f.suggestion && <p className="mt-1 text-mute">→ {f.suggestion}</p>}
                      {f.fix && f.status === "open" && <pre className="mt-1 max-h-32 overflow-auto rounded border border-line p-1 font-mono text-[10.5px]"><span className="text-bad">- {f.fix.find}</span>{"\n"}<span className="text-ok">+ {f.fix.replace}</span></pre>}
                      <div className="mt-1 flex gap-2 text-[11px]">
                        {f.status === "open" ? (
                          <>
                            {f.fix && role !== "viewer" && <button className="text-ok hover:underline" onClick={() => findingAction(rv, f, "apply")}><Check className="inline h-3 w-3" /> Apply fix</button>}
                            <button className="text-mute hover:text-ink" onClick={() => findingAction(rv, f, "dismiss")}><X className="inline h-3 w-3" /> Dismiss</button>
                          </>
                        ) : (
                          <><span className="text-mute">{f.status}</span><button className="text-mute hover:text-ink" onClick={() => findingAction(rv, f, "reopen")}><RefreshCw className="inline h-3 w-3" /> Reopen</button></>
                        )}
                      </div>
                    </li>
                  ))}
                  {rv.findings.length === 0 && <li className="text-[11px] text-ok">No problems found.</li>}
                </ul>
              </Section>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
