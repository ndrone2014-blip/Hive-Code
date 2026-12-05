"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { Bug, FileText, FlaskConical, Gauge, Languages, Lightbulb, Network, Sparkles, TriangleAlert, Wand2 } from "lucide-react";
import { get, post } from "@/lib/api";
import { LANGUAGE_LABEL, LANGUAGES } from "@/lib/format";
import type { Project } from "@/lib/types";
import { PageHeader } from "@/components/AppShell";
import { Markdown } from "@/components/Markdown";
import { ErrorBox, Spinner } from "@/components/ui";
import { ProviderSelect, useProviders } from "@/features/chat/ChatPanel";

const TOOLS = [
  { id: "generate", name: "Code Generator", icon: Wand2, desc: "Describe what you want; get working code.", placeholder: "e.g. A Python function that reads a CSV and prints the average of the 'price' column", project: false },
  { id: "bugs", name: "Bug Finder", icon: Bug, desc: "Paste code; find bugs and get fixes.", placeholder: "Paste the code to check…", project: true },
  { id: "explain", name: "Code Explainer", icon: Lightbulb, desc: "Beginner-friendly, step-by-step explanations.", placeholder: "Paste code to explain…", project: false },
  { id: "optimize", name: "Code Optimizer", icon: Gauge, desc: "Performance and readability improvements.", placeholder: "Paste code to improve…", project: true },
  { id: "docs", name: "Documentation Generator", icon: FileText, desc: "READMEs, docstrings and API docs.", placeholder: "Paste code, or pick a project to document…", project: true },
  { id: "analyze", name: "Project Analyzer", icon: Network, desc: "Structure, architecture and risks of a project.", placeholder: "Optional: what should the analysis focus on?", project: true, projectRequired: true },
  { id: "tests", name: "Test Generator", icon: FlaskConical, desc: "Unit tests with the right framework.", placeholder: "Paste code to test…", project: true },
  { id: "error", name: "Error Translator", icon: TriangleAlert, desc: "Turn scary error messages into plain English.", placeholder: "Paste the error message (and the code, if you have it)…", project: false },
  { id: "convert", name: "Language Converter", icon: Languages, desc: "Translate code to another language.", placeholder: "Paste code to convert…", project: false },
];

export default function ToolsPage() {
  const providers = useProviders();
  const [tool, setTool] = useState(TOOLS[0]);
  const [input, setInput] = useState("");
  const [language, setLanguage] = useState("");
  const [target, setTarget] = useState("python");
  const [projectId, setProjectId] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [provider, setProvider] = useState("auto");
  const [output, setOutput] = useState<{ text: string; provider: string; model: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    get<Project[]>("/projects").then(setProjects).catch(() => undefined);
  }, []);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setOutput(null);
    try {
      const r = await post<{ output: string; provider: string; model: string }>("/ai/tools/run", {
        tool: tool.id,
        input,
        language: language || null,
        target_language: tool.id === "convert" ? target : null,
        project_id: tool.project && projectId ? projectId : null,
        provider,
      });
      setOutput({ text: r.output, provider: r.provider, model: r.model });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const needsProject = "projectRequired" in tool && tool.projectRequired;

  return (
    <div>
      <PageHeader title="AI Tools" subtitle="Focused helpers powered by your AI provider." />
      <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
        <nav className="grid gap-1 self-start sm:grid-cols-2 lg:grid-cols-1" aria-label="Tools">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              onClick={() => { setTool(t); setOutput(null); setError(null); }}
              aria-pressed={tool.id === t.id}
              className={clsx("flex items-start gap-3 rounded-lg px-3 py-2.5 text-left", tool.id === t.id ? "bg-accent/12 ring-1 ring-accent/30" : "hover:bg-card")}
            >
              <t.icon className={clsx("mt-0.5 h-4 w-4 shrink-0", tool.id === t.id ? "text-accent" : "text-mute")} />
              <div>
                <div className="text-sm font-medium">{t.name}</div>
                <div className="text-xs text-mute">{t.desc}</div>
              </div>
            </button>
          ))}
        </nav>
        <div className="min-w-0">
          <form onSubmit={run} className="card space-y-3 p-4">
            <h2 className="flex items-center gap-2 font-medium"><tool.icon className="h-4 w-4 text-accent" /> {tool.name}</h2>
            {tool.project && (
              <div>
                <label className="label" htmlFor="proj">{needsProject ? "Project to analyze" : "Use a whole project instead (optional)"}</label>
                <select id="proj" className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)} required={!!needsProject}>
                  <option value="">{needsProject ? "Choose a project…" : "No project — use the text below"}</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            )}
            <textarea
              className="input min-h-48 font-mono text-[13px]"
              placeholder={tool.placeholder}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              aria-label="Input"
              required={!(tool.project && projectId)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <select className="input !w-auto !py-1 text-xs" value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Language">
                <option value="">Language: detect</option>
                {LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGE_LABEL[l]}</option>)}
              </select>
              {tool.id === "convert" && (
                <select className="input !w-auto !py-1 text-xs" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Target language">
                  {LANGUAGES.map((l) => <option key={l} value={l}>To {LANGUAGE_LABEL[l]}</option>)}
                </select>
              )}
              <ProviderSelect value={provider} onChange={setProvider} providers={providers} />
              <button className="btn-primary ml-auto" disabled={busy}>
                {busy ? <Spinner /> : <Sparkles className="h-4 w-4" />} Run {tool.name}
              </button>
            </div>
          </form>
          <ErrorBox message={error} className="mt-4" />
          {output && (
            <div className="card fade-up mt-4 p-5">
              <div className="mb-2 text-[11px] text-mute">{output.provider} · {output.model}</div>
              <Markdown text={output.text} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
