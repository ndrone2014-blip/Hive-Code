"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import clsx from "clsx";
import Editor, { loader, type OnMount } from "@monaco-editor/react";
import { SafeDiffEditor } from "@/components/SafeDiffEditor";
import type * as Monaco from "monaco-editor";
import {
  ArrowLeft,
  Bot,
  Brain,
  Bug,
  ChevronRight,
  CloudUpload,
  Columns2,
  Command as CommandIcon,
  Database,
  Download,
  FilePlus2,
  Files,
  FolderPlus,
  GitBranch,
  GitCompare,
  History,
  KeyRound,
  Keyboard,
  Loader2,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Rocket,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { get, openSocket, patch, post, put, del, upload } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { languageFor, LANGUAGE_LABEL } from "@/lib/format";
import type { Diagnostic, GitStatus, ParsedError, ParsedTests, Project, ProjectFile, ProjectRole, User } from "@/lib/types";
import { Logo, Modal, PageLoader, Spinner, useDialogs } from "@/components/ui";
import { Markdown } from "@/components/Markdown";
import { NetworkBanner } from "@/components/AppShell";
import { ChatPanel } from "@/features/chat/ChatPanel";
import { AgentPanel } from "@/features/workspace/AgentPanel";
import { BottomPanel, type BottomTab, type Problem, type TermLine, type TermSession } from "@/features/workspace/BottomPanel";
import { CommandPalette, type Command, type SymbolHit } from "@/features/workspace/CommandPalette";
import { computeDiagnostics, toMarkers } from "@/features/workspace/diagnostics";
import { EditorSettings, readEditorPrefs, type EditorPrefs } from "@/features/workspace/EditorSettings";
import { FileTree } from "@/features/workspace/FileTree";
import { HistoryPanel } from "@/features/workspace/HistoryPanel";
import { commentInstruction, hiveHandlers, setupMonaco } from "@/features/workspace/monacoSetup";
import { PatchView } from "@/features/workspace/PatchView";
import { PreviewPane } from "@/features/workspace/PreviewPane";
import { BROWSER_RUNNABLE, buildPreview, runInBrowser } from "@/features/workspace/runner";
import { BotPanel } from "@/features/workspace/panels/BotPanel";
import { DataPanel } from "@/features/workspace/panels/DataPanel";
import { DebugPanel } from "@/features/workspace/panels/DebugPanel";
import { DeployPanel } from "@/features/workspace/panels/DeployPanel";
import { EnvPanel } from "@/features/workspace/panels/EnvPanel";
import { GitPanel } from "@/features/workspace/panels/GitPanel";
import { InsightsPanel } from "@/features/workspace/panels/InsightsPanel";

loader.config({ paths: { vs: "/monaco/vs" } });

type MonacoNS = typeof Monaco;
type RightTab = "assistant" | "agent" | "history";
type LeftView = "files" | "search" | "git" | "debug" | "bot" | "deploy" | "data" | "insights" | "env";
type ExecResult = {
  run_id: string; exit_code: number; stdout: string; stderr: string; timed_out: boolean; duration_ms: number;
  errors?: ParsedError[]; tests?: ParsedTests | null;
};
type DiffState = {
  title: string;
  loading?: boolean;
  path?: string;
  original?: string;
  modified?: string;
  patch?: string;
  files?: { path: string; added: number | null; removed: number | null }[];
  note?: string;
};

const uriFor = (m: MonacoNS, path: string) => m.Uri.parse(`file:///${path}`);
const pathOf = (uri: Monaco.Uri) => decodeURIComponent(uri.path.replace(/^\//, ""));
const newRunId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random()}`).replace(/[^a-f0-9]/g, "").padEnd(32, "0").slice(0, 32);

const VIEWS: { key: LeftView; label: string; icon: React.ElementType; keys?: string }[] = [
  { key: "files", label: "Explorer", icon: Files, keys: "Ctrl+Shift+E" },
  { key: "search", label: "Search in files", icon: Search, keys: "Ctrl+Shift+F" },
  { key: "git", label: "Source control (Git)", icon: GitBranch, keys: "Ctrl+Shift+H" },
  { key: "debug", label: "Run & Debug", icon: Bug, keys: "Ctrl+Shift+D" },
  { key: "bot", label: "Discord bot", icon: Bot },
  { key: "deploy", label: "Deploy & domains", icon: Rocket },
  { key: "data", label: "Database & API explorer", icon: Database },
  { key: "insights", label: "Architect, health & review", icon: Brain },
  { key: "env", label: "Environment variables", icon: KeyRound },
];

export default function WorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user, loading, setUser } = useAuth();
  const { toast, confirm, prompt } = useDialogs();

  const [project, setProject] = useState<Project | null>(null);
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [problems, setProblems] = useState<Problem[]>([]);
  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [leftView, setLeftView] = useState<LeftView>("files");
  const [leftOpen, setLeftOpen] = useState(true);
  const [leftWidth, setLeftWidth] = useState(272);
  const [searchQ, setSearchQ] = useState("");
  const [searchOpts, setSearchOpts] = useState({ regex: false });
  const [searchHits, setSearchHits] = useState<{ path: string; line: number; text: string }[]>([]);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightTab>("assistant");
  const [rightWidth, setRightWidth] = useState(400);
  const [bottomH, setBottomH] = useState(240);
  const [bottomTab, setBottomTab] = useState<BottomTab>("terminal");
  const [sessions, setSessions] = useState<TermSession[]>([{ id: "t1", name: "Terminal 1", lines: [] }]);
  const [activeSession, setActiveSessionState] = useState("t1");
  const [running, setRunning] = useState(false);
  const [stdin, setStdin] = useState("");
  const [runTarget, setRunTarget] = useState<"browser" | "server">("browser");
  const [serverExec, setServerExec] = useState(false);
  const [testCommand, setTestCommand] = useState("pytest -q");
  const [testResult, setTestResult] = useState<{ passed: boolean; output: string; where: string; tests?: ParsedTests | null; ms?: number } | null>(null);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState(0);
  const [previewLogs, setPreviewLogs] = useState<{ level: string; text: string }[]>([]);
  const [convId, setConvId] = useState<string | null>(null);
  const [liveEvent, setLiveEvent] = useState<{ run_id: string; seq: number } | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [runsKey, setRunsKey] = useState(0);
  const [guardBusy, setGuardBusy] = useState(false);
  const [fix, setFix] = useState<{ path: string; explanation: string; original: string; fixed: string | null } | null>(null);
  const [explain, setExplain] = useState<{ message: string; hint?: string; detail?: string; loading?: boolean } | null>(null);
  const [aiStatus, setAiStatus] = useState<string | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [agentSeed, setAgentSeed] = useState<string | null>(null);
  const [palette, setPalette] = useState<{ open: boolean; initial: string }>({ open: false, initial: "" });
  const [splitPath, setSplitPath] = useState<string | null>(null);
  const [diffView, setDiffView] = useState<DiffState | null>(null);
  const [breakpoints, setBreakpoints] = useState<string[]>([]);
  const [debugLine, setDebugLine] = useState<{ path: string; line: number } | null>(null);
  const [fileSymbols, setFileSymbols] = useState<SymbolHit[]>([]);
  const [git, setGit] = useState<GitStatus | null>(null);

  const monacoRef = useRef<MonacoNS | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const splitRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const saved = useRef(new Map<string, string>());
  const lintTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const autosaveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const cancelRun = useRef<(() => void) | null>(null);
  const execRunId = useRef<string | null>(null);
  const execSession = useRef("t1");
  const streamed = useRef(false);
  const fileCache = useRef(new Map<string, string>());
  const activeRef = useRef<string | null>(null);
  activeRef.current = active;
  const splitPathRef = useRef<string | null>(null);
  splitPathRef.current = splitPath;
  const activeSessionRef = useRef("t1");
  const sessionCounter = useRef(1);
  const mainDecos = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const splitDecos = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);

  const prefs = useMemo(() => (user?.preferences || {}) as Record<string, unknown>, [user]);
  const pref = useCallback((k: string, def: boolean) => (prefs[k] === undefined ? def : Boolean(prefs[k])), [prefs]);
  const ext = useCallback((extId: string) => {
    const e = (prefs.extensions || {}) as Record<string, boolean>;
    return e[extId] === undefined ? true : Boolean(e[extId]);
  }, [prefs]);
  const ed = useMemo(() => readEditorPrefs(prefs), [prefs]);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const extRef = useRef(ext);
  extRef.current = ext;

  const role: ProjectRole = project?.role || "owner";
  const canEdit = role !== "viewer";
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;

  // ---------------------------------------------------------------- terminal
  const appendLines = useCallback((sid: string, lines: TermLine[]) => {
    if (!lines.length) return;
    setSessions((ss) => ss.map((s) => (s.id === sid ? { ...s, lines: [...s.lines, ...lines].slice(-2000) } : s)));
  }, []);
  const log = useCallback((text: string, stream: TermLine["stream"] = "system", sid?: string) => appendLines(sid ?? activeSessionRef.current, [{ stream, text }]), [appendLines]);
  const setActiveSession = useCallback((sid: string) => { activeSessionRef.current = sid; setActiveSessionState(sid); }, []);
  const newSession = useCallback(() => {
    const n = ++sessionCounter.current;
    const s = { id: `t${n}`, name: `Terminal ${n}`, lines: [] };
    setSessions((ss) => [...ss, s]);
    setActiveSession(s.id);
    setBottomTab("terminal");
  }, [setActiveSession]);
  const closeSession = useCallback((sid: string) => {
    setSessions((ss) => {
      const rest = ss.filter((s) => s.id !== sid);
      if (!rest.length) {
        const n = ++sessionCounter.current;
        const fresh = { id: `t${n}`, name: `Terminal ${n}`, lines: [] };
        setActiveSession(fresh.id);
        return [fresh];
      }
      if (activeSessionRef.current === sid) setActiveSession(rest[rest.length - 1].id);
      return rest;
    });
  }, [setActiveSession]);
  const clearSession = useCallback(() => {
    const sid = activeSessionRef.current;
    setSessions((ss) => ss.map((s) => (s.id === sid ? { ...s, lines: [] } : s)));
  }, []);
  const term = sessions.find((s) => s.id === activeSession)?.lines || [];

  // ------------------------------------------------------------------ loading
  const loadFiles = useCallback(async () => {
    const f = await get<ProjectFile[]>(`/projects/${id}/files`);
    setFiles(f);
    return f;
  }, [id]);

  const loadGit = useCallback(() => {
    get<GitStatus>(`/projects/${id}/git/status`).then(setGit).catch(() => setGit(null));
  }, [id]);

  useEffect(() => {
    if (!loading && !user) router.replace(`/login?next=/workspace/${id}`);
  }, [loading, user, router, id]);

  useEffect(() => {
    if (!user) return;
    localStorage.setItem("hive:lastProject", id);
    get<Project>(`/projects/${id}`).then((p) => {
      setProject(p);
      if (p.settings?.test_command) setTestCommand(p.settings.test_command);
      if (p.role !== "viewer") post(`/projects/${id}/opened`).catch(() => undefined);
    }).catch(() => router.replace("/projects"));
    loadFiles().catch(() => undefined);
    get<{ server_execution: boolean }>("/execution/status").then((s) => { setServerExec(s.server_execution); if (s.server_execution) setRunTarget("server"); }).catch(() => undefined);
  }, [id, user, loadFiles, router]);

  useEffect(() => { if (user) loadGit(); }, [user, loadGit, historyKey]);

  // Leaving the workspace: drop this project's editor models so another project with the same paths starts clean.
  useEffect(() => () => {
    monacoRef.current?.editor.getModels().forEach((mdl) => { if (mdl.uri.scheme === "file") mdl.dispose(); });
  }, []);

  // Live events (agent progress + sandbox output) over WebSocket
  useEffect(() => {
    if (!user) return;
    let close: (() => void) | null = null;
    let seq = 0;
    openSocket(`project:${id}`, (ev) => {
      if (ev.type === "agent_event") setLiveEvent({ run_id: String(ev.run_id), seq: ++seq });
      if (ev.type === "exec_output" && ev.run_id && ev.run_id === execRunId.current) {
        streamed.current = true;
        appendLines(execSession.current, [{ stream: ev.stream === "stderr" ? "stderr" : "stdout", text: String(ev.data).replace(/\n$/, "") }]);
      }
    }).then((c) => (close = c)).catch(() => undefined);
    return () => close?.();
  }, [id, user, appendLines]);

  // Preview console bridge
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.data && e.data.__hive) setPreviewLogs((l) => [...l.slice(-200), { level: e.data.level, text: e.data.text }]);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  // --------------------------------------------------------------- diagnostics
  const refreshProblems = useCallback(() => {
    const m = monacoRef.current;
    if (!m) return;
    const list: Problem[] = [];
    for (const mk of m.editor.getModelMarkers({})) {
      if (mk.resource.scheme !== "file") continue;
      const path = pathOf(mk.resource);
      list.push({
        path, line: mk.startLineNumber, column: mk.startColumn, message: mk.message, source: mk.source,
        severity: mk.severity === m.MarkerSeverity.Error ? "error" : mk.severity === m.MarkerSeverity.Warning ? "warning" : "info",
      });
    }
    list.sort((a, b) => (a.severity === b.severity ? a.path.localeCompare(b.path) || a.line - b.line : a.severity === "error" ? -1 : b.severity === "error" ? 1 : a.severity === "warning" ? -1 : 1));
    setProblems(list);
  }, []);

  const lintModel = useCallback((model: Monaco.editor.ITextModel) => {
    const m = monacoRef.current;
    if (!m) return;
    if (!extRef.current("hive.live-guard")) { m.editor.setModelMarkers(model, "hive", []); return; }
    const path = pathOf(model.uri);
    clearTimeout(lintTimers.current.get(path));
    lintTimers.current.set(path, setTimeout(async () => {
      if (model.isDisposed()) return;
      try {
        const diags = await computeDiagnostics(model.getLanguageId(), model.getValue());
        if (!model.isDisposed()) m.editor.setModelMarkers(model, "hive", toMarkers(m, diags));
      } catch { /* lint is best-effort; network hiccups shouldn't spam the user */ }
    }, 450));
  }, []);

  // Re-lint open files when Live Guard is switched on or off.
  const liveGuardOn = ext("hive.live-guard");
  useEffect(() => {
    monacoRef.current?.editor.getModels().forEach((mdl) => { if (mdl.uri.scheme === "file") lintModel(mdl); });
  }, [liveGuardOn, lintModel]);

  // ------------------------------------------------------------------ preview
  const collectText = useCallback(async (filter: (p: string) => boolean) => {
    const out: Record<string, string> = {};
    const m = monacoRef.current;
    const targets = files.filter((f) => !f.is_dir && filter(f.path) && f.size_bytes < 600_000).slice(0, 300);
    await Promise.all(targets.map(async (f) => {
      const model = m?.editor.getModel(uriFor(m, f.path));
      if (model) { out[f.path] = model.getValue(); return; }
      if (fileCache.current.has(f.path)) { out[f.path] = fileCache.current.get(f.path)!; return; }
      try {
        const r = await get<{ content: string | null }>(`/projects/${id}/file?path=${encodeURIComponent(f.path)}`);
        if (r.content !== null) { out[f.path] = r.content; fileCache.current.set(f.path, r.content); }
      } catch { /* skip unreadable */ }
    }));
    return out;
  }, [files, id]);

  const renderPreview = useCallback(async (path: string | null) => {
    if (!path) return;
    const all = await collectText((p) => /\.(html?|css|js|mjs|json|svg)$/i.test(p));
    setPreviewDoc(buildPreview(path, all));
    setPreviewLogs([]);
    setPreviewKey((k) => k + 1);
  }, [collectText]);

  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const schedulePreview = useCallback(() => {
    if (!previewPath) return;
    if (previewTimer.current) clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => renderPreview(previewPath), 700);
  }, [previewPath, renderPreview]);
  const schedulePreviewRef = useRef(schedulePreview);
  schedulePreviewRef.current = schedulePreview;

  // ------------------------------------------------------------------- files
  const save = useCallback(async (path?: string | null) => {
    const m = monacoRef.current;
    const p = path ?? activeRef.current;
    if (!m || !p || !canEditRef.current) return;
    const model = m.editor.getModel(uriFor(m, p));
    if (!model) return;
    // Format on save runs the editor's own formatter for this language, if it has one.
    const pr = readEditorPrefs(prefsRef.current);
    if (pr.formatOnSave && extRef.current("hive.formatter")) {
      const host = [editorRef.current, splitRef.current].find((e) => e?.getModel() === model);
      const action = host?.getAction("editor.action.formatDocument");
      if (action && action.isSupported()) { try { await action.run(); } catch { /* no formatter for this language */ } }
    }
    const content = model.getValue();
    try {
      await put(`/projects/${id}/file`, { path: p, content });
      saved.current.set(p, content);
      fileCache.current.set(p, content);
      setDirty((d) => { const x = new Set(d); x.delete(p); return x; });
      setHistoryKey((k) => k + 1);
      if (Boolean(prefsRef.current.guardOnSave)) runGuardRef.current?.(p);
    } catch (e) {
      toast(`Couldn't save ${p}: ${(e as Error).message}`, "bad");
    }
  }, [id, toast]);
  const saveRef = useRef(save);
  saveRef.current = save;

  const saveAll = useCallback(async () => {
    const list = [...dirty];
    for (const p of list) await save(p);
    if (list.length) toast(`Saved ${list.length} file(s)`);
  }, [dirty, save, toast]);

  /** Get (or load) the editor model for a project file. */
  const ensureModel = useCallback(async (path: string) => {
    const m = monacoRef.current;
    if (!m) return null;
    const existing = m.editor.getModel(uriFor(m, path));
    if (existing) return existing;
    try {
      const r = await get<{ content: string | null; binary: boolean }>(`/projects/${id}/file?path=${encodeURIComponent(path)}`);
      if (r.binary || r.content === null) { toast("This is a binary file and can't be edited here.", "info"); return null; }
      const model = m.editor.getModel(uriFor(m, path)) || m.editor.createModel(r.content, languageFor(path), uriFor(m, path));
      saved.current.set(path, r.content);
      lintModel(model);
      return model;
    } catch (e) {
      toast((e as Error).message, "bad");
      return null;
    }
  }, [id, lintModel, toast]);

  const openFile = useCallback(async (path: string, line?: number) => {
    const edr = editorRef.current;
    if (!edr) return;
    if (!path && line) { // "go to line" from the palette
      edr.revealLineInCenter(line);
      edr.setPosition({ lineNumber: line, column: 1 });
      edr.focus();
      return;
    }
    const model = await ensureModel(path);
    if (!model) return;
    edr.setModel(model);
    setTabs((t) => (t.includes(path) ? t : [...t, path]));
    setActive(path);
    if (/\.html?$/i.test(path)) setPreviewPath(path);
    if (line) {
      edr.revealLineInCenter(line);
      edr.setPosition({ lineNumber: line, column: 1 });
    }
    edr.focus();
  }, [ensureModel]);

  // Open a sensible first file once the editor is ready.
  const [editorReady, setEditorReady] = useState(false);
  const opened = useRef(false);
  useEffect(() => {
    if (!editorReady || opened.current || files.length === 0) return;
    opened.current = true;
    const qs = new URLSearchParams(window.location.search);
    const want = qs.get("open");
    if (want && files.some((f) => f.path === want && !f.is_dir)) { openFile(want, Number(qs.get("line")) || undefined); return; }
    const pick = ["main.py", "bot.py", "index.html", "index.js", "src/index.ts", "main.lua", "app.py", "README.md"].find((n) => files.some((f) => f.path === n)) || files.find((f) => !f.is_dir)?.path;
    if (pick) openFile(pick);
  }, [editorReady, files, openFile]);

  useEffect(() => { if (previewPath) renderPreview(previewPath); }, [previewPath]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeTab = useCallback(async (path: string) => {
    if (dirty.has(path) && !(await confirm({ title: "Close without saving?", message: `${path} has unsaved changes.`, confirmLabel: "Close anyway", danger: true }))) return;
    const m = monacoRef.current;
    const model = m?.editor.getModel(uriFor(m, path));
    setTabs((t) => {
      const next = t.filter((x) => x !== path);
      if (activeRef.current === path) {
        const n = next[next.length - 1] || null;
        setActive(n);
        if (n && m) editorRef.current?.setModel(m.editor.getModel(uriFor(m, n)));
        else editorRef.current?.setModel(null);
      }
      return next;
    });
    setDirty((d) => { const x = new Set(d); x.delete(path); return x; });
    if (splitPathRef.current !== path) {
      model?.dispose();
      saved.current.delete(path);
    }
    refreshProblems();
  }, [dirty, confirm, refreshProblems]);

  /** After the agent, Git, a revert or an upload: refresh the tree and reload open files that aren't dirty. */
  const syncFromServer = useCallback(async () => {
    const m = monacoRef.current;
    fileCache.current.clear();
    const list = await loadFiles();
    const exists = new Set(list.map((f) => f.path));
    const open = new Set([...tabs, ...(splitPathRef.current ? [splitPathRef.current] : [])]);
    for (const p of open) {
      const model = m?.editor.getModel(uriFor(m!, p));
      if (!exists.has(p)) {
        setTabs((t) => t.filter((x) => x !== p));
        if (splitPathRef.current === p) setSplitPath(null);
        if (activeRef.current === p) { setActive(null); editorRef.current?.setModel(null); }
        model?.dispose();
        continue;
      }
      if (model && !dirty.has(p)) {
        try {
          const r = await get<{ content: string | null }>(`/projects/${id}/file?path=${encodeURIComponent(p)}`);
          if (r.content !== null && r.content !== model.getValue()) {
            saved.current.set(p, r.content); // before the edit, so it doesn't count as an unsaved change
            model.pushEditOperations([], [{ range: model.getFullModelRange(), text: r.content }], () => null);
          }
        } catch { /* keep the open copy */ }
      }
    }
    setHistoryKey((k) => k + 1);
    if (previewPath) renderPreview(previewPath);
  }, [loadFiles, tabs, dirty, id, previewPath, renderPreview]);

  async function createEntry(dir: string, isDir: boolean) {
    if (!canEdit) return toast("You have view-only access to this project.", "info");
    const name = await prompt({ title: isDir ? "New folder" : "New file", label: dir ? `Name (inside ${dir}/)` : "Name (you can use folders like src/app.py)", placeholder: isDir ? "components" : "app.py" });
    if (!name) return;
    const path = dir ? `${dir}/${name}` : name;
    try {
      await post(`/projects/${id}/files`, { path, content: "", is_dir: isDir });
      await loadFiles();
      if (!isDir) openFile(path);
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  }

  async function renameEntry(path: string) {
    if (!canEdit) return toast("You have view-only access to this project.", "info");
    const next = await prompt({ title: "Rename", label: "New path", initial: path });
    if (!next || next === path) return;
    if ([...dirty].some((d) => d === path || d.startsWith(path + "/"))) await saveAll();
    try {
      await post(`/projects/${id}/rename`, { path, new_path: next });
      const m = monacoRef.current;
      for (const t of tabs.filter((t) => t === path || t.startsWith(path + "/"))) {
        m?.editor.getModel(uriFor(m, t))?.dispose();
        setTabs((x) => x.filter((y) => y !== t));
        if (activeRef.current === t) setActive(null);
      }
      if (splitPathRef.current && (splitPathRef.current === path || splitPathRef.current.startsWith(path + "/"))) setSplitPath(null);
      await loadFiles();
      if (!files.find((f) => f.path === path)?.is_dir) openFile(next);
      setHistoryKey((k) => k + 1);
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  }

  async function deleteEntry(path: string, isDir: boolean) {
    if (!canEdit) return toast("You have view-only access to this project.", "info");
    if (!(await confirm({ title: `Delete ${isDir ? "folder" : "file"}?`, message: `${path}${isDir ? " and everything inside it" : ""} will be deleted. You can restore deleted files from History → Deleted files.`, confirmLabel: "Delete", danger: true }))) return;
    try {
      await del(`/projects/${id}/file?path=${encodeURIComponent(path)}`);
      const m = monacoRef.current;
      for (const t of tabs.filter((t) => t === path || t.startsWith(path + "/"))) {
        m?.editor.getModel(uriFor(m, t))?.dispose();
        setTabs((x) => x.filter((y) => y !== t));
        if (activeRef.current === t) { setActive(null); editorRef.current?.setModel(null); }
      }
      if (splitPathRef.current && (splitPathRef.current === path || splitPathRef.current.startsWith(path + "/"))) setSplitPath(null);
      await loadFiles();
      setHistoryKey((k) => k + 1);
      refreshProblems();
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  }

  // ------------------------------------------------------------------ running
  /** Run something in the isolated server sandbox, streaming output into a terminal session. */
  const execServer = useCallback(async (sid: string, body: { file?: string; command?: string; kind?: "run" | "test" | "terminal"; stdin?: string }) => {
    const runId = newRunId();
    execRunId.current = runId;
    execSession.current = sid;
    streamed.current = false;
    setRunning(true);
    try {
      const r = await post<ExecResult>(`/projects/${id}/execute`, { ...body, run_id: runId });
      if (!streamed.current) await new Promise((res) => setTimeout(res, 300)); // late WebSocket frames
      if (!streamed.current) {
        execRunId.current = null; // ignore anything that arrives now; print the full result instead
        appendLines(sid, [
          ...(r.stdout ? [{ stream: "stdout" as const, text: r.stdout.replace(/\n$/, "") }] : []),
          ...(r.stderr ? [{ stream: "stderr" as const, text: r.stderr.replace(/\n$/, "") }] : []),
        ]);
      }
      appendLines(sid, [{ stream: "system", text: r.timed_out ? "⏱ Timed out (the sandbox stopped it)" : `Exited with code ${r.exit_code} in ${(r.duration_ms / 1000).toFixed(1)}s (sandbox)` }]);
      if (r.errors?.length) appendLines(sid, [{ stream: "system", text: `Found ${r.errors.length} error${r.errors.length > 1 ? "s" : ""}: ${r.errors[0].type}: ${r.errors[0].message.slice(0, 140)}. Open Run & Debug for the stack trace and an AI explanation.` }]);
      setRunsKey((k) => k + 1);
      return r;
    } finally {
      setRunning(false);
    }
  }, [id, appendLines]);

  const stopRun = useCallback(async () => {
    if (cancelRun.current) { cancelRun.current(); cancelRun.current = null; setRunning(false); log("Stopped."); return; }
    const rid = execRunId.current;
    if (rid) {
      try { await post(`/projects/${id}/execute/${rid}/stop`); log("Stop requested. The sandbox is ending the process…", "system", execSession.current); }
      catch (e) { log((e as Error).message, "stderr"); }
    }
  }, [id, log]);

  /** Browser runs happen on the user's machine; record them (labelled "browser") so Run & Debug and Health can use them. */
  const recordBrowserRun = useCallback(async (kind: "run" | "test", command: string, exit_code: number | null, timed_out: boolean, durationMs: number, output: string) => {
    const duration_ms = Math.max(0, Math.round(durationMs));
    if (!canEditRef.current) return null;
    try {
      const r = await post<{ errors?: ParsedError[]; tests?: ParsedTests | null }>(`/projects/${id}/runs`, { kind, command, exit_code, timed_out, duration_ms, output: output.slice(-190_000) });
      setRunsKey((k) => k + 1);
      return r;
    } catch { return null; }
  }, [id]);

  const runPath = useCallback(async (path: string) => {
    if (!path) return;
    if (/\.html?$/i.test(path)) {
      setPreviewPath(path);
      setBottomTab("preview");
      renderPreview(path);
      return;
    }
    if (dirty.size && canEdit) await saveAll();
    setBottomTab("terminal");
    const sid = activeSessionRef.current;
    if (runTarget === "server" && serverExec && canEdit) {
      appendLines(sid, [{ stream: "cmd", text: `$ run ${path}` }]);
      try {
        const r = await execServer(sid, { file: path, stdin });
        if (/EOFError/.test(r.stderr) && !stdin.trim()) log("💡 Your program asked for input but the Program input box is empty. Type one answer per line there, then press Run again.", "system", sid);
      } catch (e) {
        log((e as Error).message, "stderr", sid);
      }
      return;
    }
    if (!BROWSER_RUNNABLE.test(path)) {
      log(`${path} can't run in the browser. Browser runs support .py, .js and .ts files${serverExec ? "; switch Run on → Server." : "."}`, "stderr", sid);
      return;
    }
    appendLines(sid, [{ stream: "cmd", text: `$ run ${path}` }]);
    setRunning(true);
    const extn = path.split(".").pop();
    const all = await collectText((p) => (extn === "py" ? p.endsWith(".py") || /\.(txt|csv|json)$/.test(p) : /\.(js|mjs|cjs|ts|json)$/.test(p)));
    let sawEof = false;
    let output = "";
    const { promise, cancel } = runInBrowser(path, all, (e) => {
      if (e.text.includes("EOFError")) sawEof = true;
      output += e.text;
      appendLines(sid, [{ stream: e.stream, text: e.text.replace(/\n$/, "") }]);
    }, { stdin });
    cancelRun.current = cancel;
    const r = await promise;
    cancelRun.current = null;
    setRunning(false);
    log(r.timedOut ? "⏱ Timed out" : `Exited with code ${r.exitCode} in ${(r.durationMs / 1000).toFixed(1)}s (in your browser)`, "system", sid);
    if (sawEof && !stdin.trim()) log("💡 Your program asked for input but the Program input box is empty. Type one answer per line there, then press Run again.", "system", sid);
    const rec = await recordBrowserRun("run", `run ${path}`, r.exitCode, r.timedOut, r.durationMs, output);
    if (rec?.errors?.length) log(`Found ${rec.errors.length} error${rec.errors.length > 1 ? "s" : ""}: ${rec.errors[0].type}. Open Run & Debug for the stack trace and an AI explanation.`, "system", sid);
  }, [dirty, canEdit, saveAll, runTarget, serverExec, log, appendLines, renderPreview, collectText, stdin, execServer, recordBrowserRun]);

  const runTests = useCallback(async () => {
    if (dirty.size && canEdit) await saveAll();
    setBottomTab("tests");
    setTestResult(null);
    try {
      if (serverExec && canEdit) {
        const r = await execServer(activeSessionRef.current, { command: testCommand, kind: "test" });
        setTestResult({ passed: r.exit_code === 0 && !r.timed_out, output: (r.stdout + r.stderr).trim() || "(no output)", where: "server sandbox", tests: r.tests, ms: r.duration_ms });
      } else if (testCommand.trim().startsWith("pytest") || testCommand.includes("-m pytest")) {
        setRunning(true);
        let out = "";
        const all = await collectText((p) => p.endsWith(".py") || /\.(txt|csv|json|ini|toml|cfg)$/.test(p));
        const { promise, cancel } = runInBrowser("__tests__.py", all, (e) => { out += e.text; }, { mode: "test", timeoutMs: 60000 });
        cancelRun.current = cancel;
        const r = await promise;
        cancelRun.current = null;
        setRunning(false);
        const rec = await recordBrowserRun("test", testCommand, r.exitCode, r.timedOut, r.durationMs, out);
        setTestResult({ passed: r.exitCode === 0 && !r.timedOut, output: out.trim() || "(no output)", where: "in your browser", tests: rec?.tests ?? null, ms: r.durationMs });
      } else {
        setTestResult({ passed: false, output: "This server has no code sandbox configured, so only Python tests (pytest) can run, in your browser.", where: "not run" });
      }
      setHistoryKey((k) => k + 1);
    } catch (e) {
      setRunning(false);
      setTestResult({ passed: false, output: (e as Error).message, where: "error" });
    }
  }, [dirty, canEdit, saveAll, serverExec, testCommand, collectText, execServer, recordBrowserRun]);

  useEffect(() => {
    if (project?.settings?.test_command) return;
    if (files.some((f) => /(^|\/)(test_.*|.*_test)\.py$/.test(f.path))) setTestCommand("pytest -q");
    else if (files.some((f) => /\.test\.(js|mjs|cjs)$/.test(f.path))) setTestCommand("node --test");
    else if (files.some((f) => f.path.endsWith(".py"))) setTestCommand("pytest -q");
  }, [files, project?.settings?.test_command]);

  async function terminalCommand(cmd: string) {
    const sid = activeSessionRef.current;
    const [head, ...rest] = cmd.split(/\s+/);
    const arg = rest.join(" ");
    if (head === "clear") return clearSession();
    log(`❯ ${cmd}`, "cmd", sid);
    if (head === "help") {
      return log([
        "Built-in commands:",
        "  run <file>     run a file (browser or server, see the Run on switch)",
        "  open <file>    open a file in the editor",
        "  ls             list project files",
        "  cat <file>     print a file",
        "  test           run the tests (Tests tab)",
        "  clear          clear this terminal",
        serverExec ? "Anything else (pytest, python x.py, node x.js, npm test, lua x.lua) runs in the isolated sandbox." : "Server commands are unavailable on this deployment.",
      ].join("\n"), "system", sid);
    }
    if (head === "ls") return log(files.map((f) => (f.is_dir ? f.path + "/" : f.path)).join("\n") || "(empty)", "stdout", sid);
    if (head === "cat" && arg) {
      try { const r = await get<{ content: string | null }>(`/projects/${id}/file?path=${encodeURIComponent(arg)}`); return log(r.content ?? "(binary file)", "stdout", sid); }
      catch (e) { return log((e as Error).message, "stderr", sid); }
    }
    if (head === "open" && arg) return openFile(arg);
    if (head === "run") return runPath(arg || active || "");
    if (head === "test") return runTests();
    if (!serverExec || !canEdit) {
      if ((head === "python" || head === "python3" || head === "node") && arg) return runPath(arg);
      return log(!canEdit ? "You have view-only access, so server commands are off. Use run <file> to run code in your browser." : "This deployment has no server sandbox. Use run <file> to run Python/JS/TS in your browser.", "stderr", sid);
    }
    if (dirty.size) await saveAll();
    try {
      await execServer(sid, { command: cmd, stdin, kind: "terminal" });
    } catch (e) {
      log((e as Error).message, "stderr", sid);
    }
  }

  // --------------------------------------------------------------- AI helpers
  const runGuard = useCallback(async (path?: string) => {
    const m = monacoRef.current;
    const p = path || activeRef.current;
    if (!m || !p) return;
    const model = m.editor.getModel(uriFor(m, p));
    if (!model) return;
    setGuardBusy(true);
    try {
      const r = await post<{ diagnostics: Diagnostic[] }>("/ai/guard", { language: model.getLanguageId(), path: p, code: model.getValue() });
      m.editor.setModelMarkers(model, "hive-ai", toMarkers(m, r.diagnostics));
      const n = r.diagnostics.length;
      toast(n ? `Hive Guard AI found ${n} possible problem(s) in ${p}` : `Hive Guard AI: ${p} looks good ✓`, n ? "info" : "ok");
      if (n) setBottomTab("problems");
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setGuardBusy(false);
    }
  }, [toast]);
  const runGuardRef = useRef<typeof runGuard | null>(null);
  runGuardRef.current = runGuard;

  useEffect(() => {
    hiveHandlers.autocompleteEnabled = () =>
      (prefsRef.current.autocomplete === undefined ? true : Boolean(prefsRef.current.autocomplete)) && extRef.current("hive.ai-autocomplete");
    hiveHandlers.snippetsEnabled = () => extRef.current("hive.snippets");
    hiveHandlers.onCompletionError = (msg) => setAiStatus(msg.includes("No AI provider") ? "Autocomplete needs an AI key" : msg.slice(0, 80));
    hiveHandlers.quickFix = async ({ uri, line, message }) => {
      const m = monacoRef.current;
      if (!m) return;
      const model = m.editor.getModel(m.Uri.parse(uri));
      if (!model) return;
      const path = pathOf(model.uri);
      setFix({ path, explanation: "", original: model.getValue(), fixed: null });
      try {
        const r = await post<{ explanation: string; fixed_code: string | null }>("/ai/quick-fix", { message, code: model.getValue(), language: model.getLanguageId(), line });
        setFix({ path, explanation: r.explanation, original: model.getValue(), fixed: r.fixed_code });
      } catch (e) {
        setFix(null);
        toast((e as Error).message, "bad");
      }
    };
    hiveHandlers.explain = ({ message, hint }) => {
      const [msg, extra] = message.split("\n💡 ");
      setExplain({ message: msg, hint: hint || extra });
    };
  }, [toast]);

  async function explainMore() {
    if (!explain) return;
    setExplain({ ...explain, loading: true });
    const m = monacoRef.current;
    const model = m && active ? m.editor.getModel(uriFor(m, active)) : null;
    try {
      const r = await post<{ output: string }>("/ai/tools/run", { tool: "error", input: `Problem: ${explain.message}\n\nCode:\n${model?.getValue().slice(0, 12000) || ""}`, language: model?.getLanguageId() });
      setExplain({ ...explain, detail: r.output, loading: false });
    } catch (e) {
      setExplain({ ...explain, detail: `⚠️ ${(e as Error).message}`, loading: false });
    }
  }

  // ------------------------------------------------------------- breakpoints
  const toggleBreakpoint = useCallback((path: string, line: number) => {
    const key = `${path}:${line}`;
    setBreakpoints((b) => (b.includes(key) ? b.filter((x) => x !== key) : [...b, key]));
  }, []);
  const toggleBpRef = useRef(toggleBreakpoint);
  toggleBpRef.current = toggleBreakpoint;

  const decorationsFor = useCallback((path: string | null): Monaco.editor.IModelDeltaDecoration[] => {
    const m = monacoRef.current;
    if (!m || !path) return [];
    const out: Monaco.editor.IModelDeltaDecoration[] = [];
    for (const b of breakpoints) {
      const i = b.lastIndexOf(":");
      if (b.slice(0, i) !== path) continue;
      const line = Number(b.slice(i + 1));
      out.push({ range: new m.Range(line, 1, line, 1), options: { isWholeLine: true, glyphMarginClassName: "hive-bp-glyph", className: "hive-bp-line", glyphMarginHoverMessage: { value: "Breakpoint (click to remove)" }, stickiness: 1 } });
    }
    if (debugLine && debugLine.path === path) {
      out.push({ range: new m.Range(debugLine.line, 1, debugLine.line, 1), options: { isWholeLine: true, className: "hive-debug-line", glyphMarginClassName: "hive-debug-glyph" } });
    }
    return out;
  }, [breakpoints, debugLine]);

  useEffect(() => {
    if (!editorReady) return;
    if (!mainDecos.current && editorRef.current) mainDecos.current = editorRef.current.createDecorationsCollection();
    mainDecos.current?.set(decorationsFor(active));
  }, [editorReady, active, decorationsFor]);

  const [splitReady, setSplitReady] = useState(false);
  useEffect(() => {
    if (!splitReady || !splitRef.current) return;
    if (!splitDecos.current) splitDecos.current = splitRef.current.createDecorationsCollection();
    splitDecos.current.set(decorationsFor(splitPath));
  }, [splitReady, splitPath, decorationsFor]);

  const onDebugHighlight = useCallback(async (path: string | null, line: number) => {
    if (!path) { setDebugLine(null); return; }
    setDebugLine({ path, line });
    if (activeRef.current !== path) await openFile(path, line);
    else { editorRef.current?.revealLineInCenterIfOutsideViewport(line); }
  }, [openFile]);

  // ----------------------------------------------------------------- editor
  /** Content changes are tracked per model, so edits in the split editor count too. */
  const onModelChange = useCallback((model: Monaco.editor.ITextModel) => {
    const m = monacoRef.current;
    if (!m || model.isDisposed()) return;
    const path = pathOf(model.uri);
    const isDirty = model.getValue() !== saved.current.get(path);
    setDirty((d) => {
      if (d.has(path) === isDirty) return d;
      const x = new Set(d);
      if (isDirty) x.add(path); else x.delete(path);
      return x;
    });
    m.editor.setModelMarkers(model, "hive-ai", []); // AI findings are for the old text
    lintModel(model);
    schedulePreviewRef.current();
    clearTimeout(autosaveTimers.current.get(path));
    if (isDirty && canEditRef.current && readEditorPrefs(prefsRef.current).autoSave) {
      autosaveTimers.current.set(path, setTimeout(() => {
        if (!model.isDisposed() && model.getValue() !== saved.current.get(path)) saveRef.current(path);
      }, 1500));
    }
  }, [lintModel]);
  const onModelChangeRef = useRef(onModelChange);
  onModelChangeRef.current = onModelChange;

  const addSharedActions = (editor: Monaco.editor.IStandaloneCodeEditor, monaco: MonacoNS) => {
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      const mdl = editor.getModel();
      if (mdl) saveRef.current(pathOf(mdl.uri));
    });
    editor.addCommand(monaco.KeyCode.F9, () => {
      const mdl = editor.getModel();
      const pos = editor.getPosition();
      if (mdl && pos) toggleBpRef.current(pathOf(mdl.uri), pos.lineNumber);
    });
    editor.onMouseDown((e) => {
      const mdl = editor.getModel();
      if (!mdl || !e.target.position) return;
      if (e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) toggleBpRef.current(pathOf(mdl.uri), e.target.position.lineNumber);
    });
  };

  const onMount: OnMount = (editor, monaco) => {
    const mon = monaco as unknown as MonacoNS;
    editorRef.current = editor;
    monacoRef.current = mon;
    setupMonaco(mon);
    monaco.editor.setTheme("hive-dark");
    monaco.editor.onDidChangeMarkers(() => refreshProblems());
    const watch = (model: Monaco.editor.ITextModel) => {
      if (model.uri.scheme !== "file") return;
      model.onDidChangeContent(() => onModelChangeRef.current(model));
    };
    mon.editor.getModels().forEach(watch);
    mon.editor.onDidCreateModel(watch);
    editor.onDidChangeCursorPosition((e) => setCursor({ line: e.position.lineNumber, col: e.position.column }));
    addSharedActions(editor, mon);
    editor.addAction({
      id: "hive.commentToCode",
      label: "Hive: Write code from this comment",
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
      contextMenuGroupId: "hive",
      run: async (ed) => {
        const model = ed.getModel();
        const pos = ed.getPosition();
        if (!model || !pos) return;
        const line = model.getLineContent(pos.lineNumber);
        const lang = model.getLanguageId();
        const instruction = line.trim().startsWith("#") && !["python", "ruby", "shell", "yaml", "plaintext"].includes(lang) ? null : commentInstruction(line);
        if (!instruction) {
          toast("Write a comment describing what you want (e.g. “# hive: sort the list by score”), then press Ctrl+Enter on it.", "info");
          return;
        }
        const indent = /^\s*/.exec(line)?.[0] || "";
        const endOffset = model.getOffsetAt({ lineNumber: pos.lineNumber, column: line.length + 1 });
        const value = model.getValue();
        setAiStatus("Hive is writing code…");
        try {
          const r = await post<{ code: string }>("/ai/comment-to-code", { language: lang, instruction, prefix: value.slice(0, endOffset), suffix: value.slice(endOffset) });
          const code = r.code.split("\n").map((l) => (l.trim() ? indent + l : l)).join("\n");
          const at = new monaco.Range(pos.lineNumber, line.length + 1, pos.lineNumber, line.length + 1);
          ed.executeEdits("hive-comment-to-code", [{ range: at, text: "\n" + code, forceMoveMarkers: true }]);
          setAiStatus(null);
        } catch (e) {
          setAiStatus(null);
          toast((e as Error).message, "bad");
        }
      },
    });
    editor.addAction({
      id: "hive.guard",
      label: "Hive: Check this file for bugs (Hive Guard AI)",
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyG],
      contextMenuGroupId: "hive",
      run: () => runGuardRef.current?.(),
    });
    editor.addAction({
      id: "hive.askAboutSelection",
      label: "Hive: Ask the assistant about the selection",
      contextMenuGroupId: "hive",
      run: () => { setRightOpen(true); setRightTab("assistant"); },
    });
    editor.addAction({
      id: "hive.toggleBreakpoint",
      label: "Hive: Toggle breakpoint",
      contextMenuGroupId: "hive",
      run: (ed) => { const mdl = ed.getModel(); const pos = ed.getPosition(); if (mdl && pos) toggleBpRef.current(pathOf(mdl.uri), pos.lineNumber); },
    });
    setEditorReady(true);
  };

  const onSplitMount: OnMount = (editor, monaco) => {
    splitRef.current = editor;
    addSharedActions(editor, monaco as unknown as MonacoNS);
    setSplitReady(true);
  };

  // Show the chosen file in the split editor.
  useEffect(() => {
    if (!splitReady || !splitPath) return;
    let cancelled = false;
    ensureModel(splitPath).then((model) => {
      if (!cancelled && model && splitRef.current) splitRef.current.setModel(model);
    });
    return () => { cancelled = true; };
  }, [splitReady, splitPath, ensureModel]);

  const closeSplit = useCallback(() => {
    const p = splitPathRef.current;
    splitRef.current?.setModel(null);
    splitRef.current = null;
    splitDecos.current = null;
    setSplitReady(false);
    setSplitPath(null);
    // The split was the only view of this file: free its model.
    if (p && !tabs.includes(p) && !dirty.has(p)) {
      const m = monacoRef.current;
      m?.editor.getModel(uriFor(m, p))?.dispose();
      saved.current.delete(p);
    }
  }, [tabs, dirty]);

  const editorOptions = useMemo((): Monaco.editor.IStandaloneEditorConstructionOptions => ({
    fontSize: ed.fontSize,
    tabSize: ed.tabSize,
    fontFamily: "'JetBrains Mono', 'Fira Code', Menlo, Consolas, monospace",
    fontLigatures: ed.fontLigatures,
    minimap: { enabled: ed.minimap && ext("hive.minimap") },
    wordWrap: ed.wordWrap ? "on" : "off",
    lineNumbers: ed.lineNumbers,
    renderWhitespace: ed.renderWhitespace,
    smoothScrolling: true,
    cursorSmoothCaretAnimation: "on",
    bracketPairColorization: { enabled: ext("hive.bracket-colors") },
    guides: { bracketPairs: ext("hive.bracket-colors"), indentation: true },
    inlineSuggest: { enabled: true },
    quickSuggestions: { other: true, comments: false, strings: true },
    suggest: { preview: true, showSnippets: ext("hive.snippets") },
    lightbulb: { enabled: "on" as never },
    padding: { top: 10 },
    scrollBeyondLastLine: false,
    automaticLayout: true,
    stickyScroll: { enabled: ed.stickyScroll && ext("hive.sticky-scroll") },
    linkedEditing: true,
    formatOnPaste: ext("hive.formatter"),
    glyphMargin: true,
    readOnly: !canEdit,
    readOnlyMessage: { value: "You have view-only access to this project." },
  }), [ed, ext, canEdit]);

  useEffect(() => {
    editorRef.current?.updateOptions(editorOptions);
    splitRef.current?.updateOptions(editorOptions);
  }, [editorOptions, splitReady]);

  const savePrefs = useCallback(async (p: Record<string, unknown>) => {
    try { const r = await patch<{ user: User }>("/auth/profile", { preferences: p }); setUser(r.user); }
    catch (e) { toast((e as Error).message, "bad"); }
  }, [setUser, toast]);

  // ---------------------------------------------------------------- diffs
  const showDiff = useCallback(async (path: string, staged: boolean) => {
    setDiffView({ title: `${path} · ${staged ? "staged changes" : "working tree vs last commit"}`, loading: true });
    try {
      if (staged) {
        const r = await get<{ diff: string }>(`/projects/${id}/git/diff?path=${encodeURIComponent(path)}&staged=true`);
        setDiffView({ title: `${path} · staged changes`, patch: r.diff });
        return;
      }
      const [head, current] = await Promise.all([
        get<{ exists: boolean; content: string }>(`/projects/${id}/git/file?path=${encodeURIComponent(path)}&ref=HEAD`),
        (async () => {
          const m = monacoRef.current;
          const model = m?.editor.getModel(uriFor(m, path));
          if (model) return model.getValue();
          const r = await get<{ content: string | null }>(`/projects/${id}/file?path=${encodeURIComponent(path)}`).catch(() => ({ content: "" }));
          return r.content ?? "";
        })(),
      ]);
      setDiffView({
        title: `${path} · last commit ↔ now`, path, original: head.content, modified: current,
        note: head.exists ? undefined : "This file isn't in the last commit yet, so everything shows as new.",
      });
    } catch (e) {
      setDiffView(null);
      toast((e as Error).message, "bad");
    }
  }, [id, toast]);

  const showCommit = useCallback(async (sha: string) => {
    setDiffView({ title: `Commit ${sha.slice(0, 7)}`, loading: true });
    try {
      const r = await get<{ commit: { short: string; subject: string; author: string; date: string }; message: string; files: DiffState["files"]; diff: string }>(`/projects/${id}/git/show/${sha}`);
      setDiffView({ title: `${r.commit.short} · ${r.commit.subject}`, note: `${r.commit.author} · ${new Date(r.commit.date).toLocaleString()}`, files: r.files, patch: r.diff });
    } catch (e) {
      setDiffView(null);
      toast((e as Error).message, "bad");
    }
  }, [id, toast]);

  const compareWithSaved = useCallback(() => {
    const m = monacoRef.current;
    const p = activeRef.current;
    if (!m || !p) return;
    const model = m.editor.getModel(uriFor(m, p));
    setDiffView({ title: `${p} · saved ↔ unsaved edits`, path: p, original: saved.current.get(p) ?? "", modified: model?.getValue() ?? "" });
  }, []);

  const compareWithFile = useCallback(async () => {
    const p = activeRef.current;
    if (!p) return toast("Open a file first.", "info");
    const other = await prompt({ title: "Compare with…", label: `Compare ${p} with this file`, placeholder: "src/other.py" });
    if (!other) return;
    const [a, b] = await Promise.all([ensureModel(other), ensureModel(p)]);
    if (!a || !b) return;
    setDiffView({ title: `${other} ↔ ${p}`, path: p, original: a.getValue(), modified: b.getValue() });
  }, [ensureModel, prompt, toast]);

  // ---------------------------------------------------------- symbols/crumbs
  useEffect(() => {
    if (!active) { setFileSymbols([]); return; }
    let cancelled = false;
    get<SymbolHit[]>(`/projects/${id}/symbols?path=${encodeURIComponent(active)}`)
      .then((s) => { if (!cancelled) setFileSymbols(s.sort((a, b) => a.line - b.line)); })
      .catch(() => { if (!cancelled) setFileSymbols([]); });
    return () => { cancelled = true; };
  }, [id, active, historyKey]);
  const currentSymbol = useMemo(() => {
    let best: SymbolHit | null = null;
    for (const s of fileSymbols) { if (s.line <= cursor.line) best = s; else break; }
    return best;
  }, [fileSymbols, cursor.line]);
  const searchSymbols = useCallback((q: string) => get<SymbolHit[]>(`/projects/${id}/symbols?q=${encodeURIComponent(q)}`).catch(() => []), [id]);

  // ---------------------------------------------------------- project search
  useEffect(() => {
    if (leftView !== "search" || searchQ.trim().length < 2) { setSearchHits([]); return; }
    const t = setTimeout(() => get<typeof searchHits>(`/projects/${id}/search?q=${encodeURIComponent(searchQ)}${searchOpts.regex ? "&regex=true" : ""}`).then(setSearchHits).catch(() => setSearchHits([])), 300);
    return () => clearTimeout(t);
  }, [searchQ, searchOpts, leftView, id]);

  // ----------------------------------------------------------- chat context
  const ensureConversation = useCallback(async () => {
    const c = await post<{ id: string }>("/conversations", { title: `${project?.name || "Project"} chat`, project_id: id });
    setConvId(c.id);
    return c.id;
  }, [id, project]);

  const getContext = useCallback(() => {
    const edr = editorRef.current;
    const model = edr?.getModel();
    if (!edr || !model || !activeRef.current) return null;
    const sel = edr.getSelection();
    const selection = sel && !sel.isEmpty() ? model.getValueInRange(sel) : undefined;
    return { file_path: activeRef.current, file_content: model.getValue().slice(0, 40000), selection };
  }, []);

  const insertAtCursor = useCallback((code: string) => {
    const edr = editorRef.current;
    if (!edr || !edr.getModel()) return toast("Open a file first.", "info");
    if (!canEditRef.current) return toast("You have view-only access to this project.", "info");
    const sel = edr.getSelection()!;
    edr.executeEdits("hive-insert", [{ range: sel, text: code, forceMoveMarkers: true }]);
    edr.focus();
    toast("Inserted into " + activeRef.current);
  }, [toast]);

  // ------------------------------------------------------------- left views
  const showView = useCallback((v: LeftView) => {
    setLeftView((cur) => {
      if (cur === v) { setLeftOpen((o) => !o); return v; }
      setLeftOpen(true);
      return v;
    });
  }, []);
  const openView = useCallback((v: LeftView) => { setLeftView(v); setLeftOpen(true); }, []);

  const backupToDrive = useCallback(async () => {
    if (!user?.drive_connected) { router.push("/settings#drive"); return; }
    try { if (dirty.size) await saveAll(); await post(`/drive/backup/${id}`); toast("Backed up to Google Drive ✓"); }
    catch (e) { toast((e as Error).message, "bad"); }
  }, [user, router, dirty, saveAll, id, toast]);

  const formatDocument = useCallback(() => {
    const action = editorRef.current?.getAction("editor.action.formatDocument");
    if (!action || !action.isSupported()) return toast("There's no formatter for this file type.", "info");
    action.run();
  }, [toast]);

  // ------------------------------------------------------------- commands
  const commands = useMemo((): Command[] => {
    const has = !!active;
    const c: Command[] = [
      { id: "save", group: "File", label: "Save", shortcut: "Ctrl+S", run: () => save(), disabled: !has || !canEdit },
      { id: "saveAll", group: "File", label: "Save all", run: saveAll, disabled: !dirty.size },
      { id: "newFile", group: "File", label: "New file…", run: () => createEntry("", false), disabled: !canEdit },
      { id: "newFolder", group: "File", label: "New folder…", run: () => createEntry("", true), disabled: !canEdit },
      { id: "closeTab", group: "File", label: "Close editor", run: () => active && closeTab(active), disabled: !has },
      { id: "download", group: "File", label: "Download project as .zip", run: () => { window.location.href = `/api/projects/${id}/download`; } },
      { id: "drive", group: "File", label: "Back up to Google Drive", run: backupToDrive },
      { id: "format", group: "Edit", label: "Format document", shortcut: "Shift+Alt+F", run: formatDocument, disabled: !has || !canEdit },
      { id: "find", group: "Edit", label: "Find in file", shortcut: "Ctrl+F", run: () => editorRef.current?.getAction("actions.find")?.run(), disabled: !has },
      { id: "replace", group: "Edit", label: "Replace in file", shortcut: "Ctrl+H", run: () => editorRef.current?.getAction("editor.action.startFindReplaceAction")?.run(), disabled: !has || !canEdit },
      { id: "searchAll", group: "Edit", label: "Search in all files", shortcut: "Ctrl+Shift+F", run: () => openView("search") },
      { id: "gotoLine", group: "Go", label: "Go to line…", shortcut: "Ctrl+G", run: () => setPalette({ open: true, initial: ":" }), disabled: !has },
      { id: "gotoFile", group: "Go", label: "Go to file…", shortcut: "Ctrl+P", run: () => setPalette({ open: true, initial: "" }) },
      { id: "gotoSymbol", group: "Go", label: "Go to symbol in project…", shortcut: "Ctrl+T", run: () => setPalette({ open: true, initial: "@" }) },
      { id: "wrap", group: "View", label: `Word wrap: turn ${ed.wordWrap ? "off" : "on"}`, shortcut: "Alt+Z", run: () => savePrefs({ wordWrap: !ed.wordWrap }) },
      { id: "minimap", group: "View", label: `Minimap: turn ${ed.minimap ? "off" : "on"}`, run: () => savePrefs({ minimap: !ed.minimap }) },
      { id: "split", group: "View", label: splitPath ? "Close split editor" : "Split editor right", shortcut: "Ctrl+\\", run: () => (splitPath ? closeSplit() : active && setSplitPath(active)), disabled: !has && !splitPath },
      { id: "sidebar", group: "View", label: "Toggle side bar", shortcut: "Ctrl+B", run: () => setLeftOpen((o) => !o) },
      { id: "aiPanel", group: "View", label: "Toggle AI panel", run: () => setRightOpen((o) => !o) },
      { id: "settings", group: "Preferences", label: "Editor settings…", run: () => setSettingsOpen(true) },
      { id: "shortcuts", group: "Help", label: "Keyboard shortcuts", run: () => setKeysOpen(true) },
      { id: "autocomplete", group: "Preferences", label: `AI autocomplete: turn ${pref("autocomplete", true) ? "off" : "on"}`, run: () => savePrefs({ autocomplete: !pref("autocomplete", true) }) },
      { id: "extensions", group: "Preferences", label: "Manage extensions", run: () => router.push("/extensions") },
      { id: "run", group: "Run", label: "Run current file", shortcut: "F5", run: () => active && runPath(active), disabled: !has || running },
      { id: "stop", group: "Run", label: "Stop the running program", run: stopRun, disabled: !running },
      { id: "tests", group: "Run", label: "Run tests", run: runTests, disabled: running },
      { id: "debug", group: "Run", label: "Open Run & Debug (time-travel debugger)", shortcut: "Ctrl+Shift+D", run: () => openView("debug") },
      { id: "bp", group: "Run", label: "Toggle breakpoint on this line", shortcut: "F9", run: () => active && toggleBreakpoint(active, cursor.line), disabled: !has },
      { id: "bpClear", group: "Run", label: "Remove all breakpoints", run: () => setBreakpoints([]), disabled: !breakpoints.length },
      { id: "termNew", group: "Terminal", label: "New terminal", run: newSession },
      { id: "termClear", group: "Terminal", label: "Clear terminal", run: clearSession },
      { id: "terminal", group: "Terminal", label: "Show terminal", run: () => setBottomTab("terminal") },
      { id: "problems", group: "View", label: "Show problems", run: () => setBottomTab("problems") },
      { id: "preview", group: "View", label: "Show preview", run: () => setBottomTab("preview") },
      { id: "guard", group: "AI", label: "Hive Guard: check this file for bugs", shortcut: "Ctrl+Shift+G", run: () => runGuard(), disabled: !has },
      { id: "assistant", group: "AI", label: "Ask the assistant", run: () => { setRightOpen(true); setRightTab("assistant"); } },
      { id: "agent", group: "AI", label: "Open the agent", run: () => { setRightOpen(true); setRightTab("agent"); } },
      { id: "review", group: "AI", label: "AI code review", run: () => openView("insights") },
      { id: "architect", group: "AI", label: "Architecture diagrams", run: () => openView("insights") },
      { id: "git", group: "Git", label: "Open source control", shortcut: "Ctrl+Shift+H", run: () => openView("git") },
      { id: "diffHead", group: "Git", label: "Compare with last commit", run: () => active && showDiff(active, false), disabled: !has || !git?.initialized },
      { id: "diffSaved", group: "Edit", label: "Compare with saved version", run: compareWithSaved, disabled: !has || !dirty.has(active || "") },
      { id: "diffFile", group: "Edit", label: "Compare with another file…", run: compareWithFile, disabled: !has },
      { id: "history", group: "File", label: "File history and snapshots", run: () => { setRightOpen(true); setRightTab("history"); } },
      { id: "deploy", group: "Deploy", label: "Deploy & custom domains", run: () => openView("deploy") },
      { id: "bot", group: "Deploy", label: "Discord bot: start, stop and console", run: () => openView("bot") },
      { id: "data", group: "Tools", label: "Database & API explorer", run: () => openView("data") },
      { id: "env", group: "Tools", label: "Environment variables & secrets", run: () => openView("env") },
      { id: "projects", group: "Go", label: "Back to projects", run: () => router.push("/projects") },
    ];
    return c;
    // createEntry is a plain function that reads current state; listing it would rebuild on every render.
  }, [active, canEdit, dirty, id, save, saveAll, closeTab, backupToDrive, formatDocument, openView, ed, savePrefs, splitPath, closeSplit, pref, router, runPath, running, stopRun, runTests, toggleBreakpoint, cursor.line, breakpoints.length, newSession, clearSession, runGuard, showDiff, git?.initialized, compareWithSaved, compareWithFile]); // eslint-disable-line react-hooks/exhaustive-deps

  // Global shortcuts (capture phase so they work while the editor has focus)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      if (mod && e.shiftKey && k === "p") { stop(); setPalette({ open: true, initial: ">" }); return; }
      if (mod && !e.shiftKey && k === "p") { stop(); setPalette({ open: true, initial: "" }); return; }
      if (mod && !e.shiftKey && k === "t") { stop(); setPalette({ open: true, initial: "@" }); return; }
      if (mod && !e.shiftKey && k === "b") { stop(); setLeftOpen((o) => !o); return; }
      if (mod && !e.shiftKey && e.key === "\\") { stop(); if (splitPathRef.current) closeSplit(); else if (activeRef.current) setSplitPath(activeRef.current); return; }
      if (mod && e.shiftKey && k === "f") { stop(); openView("search"); return; }
      if (mod && e.shiftKey && k === "e") { stop(); openView("files"); return; }
      if (mod && e.shiftKey && k === "d") { stop(); openView("debug"); return; }
      if (mod && e.shiftKey && k === "h") { stop(); openView("git"); return; }
      if (e.altKey && !mod && k === "z") { stop(); savePrefs({ wordWrap: !readEditorPrefs(prefsRef.current).wordWrap }); return; }
      if (mod && !e.shiftKey && k === "s" && !(e.target instanceof HTMLElement && e.target.closest(".monaco-editor"))) { e.preventDefault(); save(); return; }
      if (e.key === "F5") { e.preventDefault(); if (activeRef.current) runPath(activeRef.current); }
    };
    window.addEventListener("keydown", onKey, true);
    const beforeUnload = (e: BeforeUnloadEvent) => { if (dirty.size) e.preventDefault(); };
    window.addEventListener("beforeunload", beforeUnload);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("beforeunload", beforeUnload); };
  }, [save, runPath, dirty, closeSplit, openView, savePrefs]);

  // --------------------------------------------------------------- resizing
  const drag = (kind: "bottom" | "right" | "left") => (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY, startX = e.clientX, h0 = bottomH, w0 = rightWidth, l0 = leftWidth;
    const move = (ev: MouseEvent) => {
      if (kind === "bottom") setBottomH(Math.min(Math.max(h0 + (startY - ev.clientY), 90), window.innerHeight - 200));
      else if (kind === "right") setRightWidth(Math.min(Math.max(w0 + (startX - ev.clientX), 300), 720));
      else setLeftWidth(Math.min(Math.max(l0 + (ev.clientX - startX), 200), 560));
    };
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  if (loading || !user) return <PageLoader />;

  const errors = problems.filter((p) => p.severity === "error").length;
  const warnings = problems.filter((p) => p.severity === "warning").length;
  const activeLang = active ? languageFor(active) : null;
  const gitChanges = git?.files?.length || 0;

  const tabStrip = (
    <div className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-line bg-bg2/40" role="tablist" aria-label="Open files">
      {tabs.map((t) => (
        <div key={t} role="tab" aria-selected={t === active} title={t}
          className={clsx("group flex shrink-0 cursor-pointer items-center gap-1.5 border-r border-line px-3 text-xs", t === active ? "bg-[#0e1118] text-ink" : "text-mute hover:text-ink")}
          onClick={() => openFile(t)} onAuxClick={(e) => { if (e.button === 1) closeTab(t); }}>
          <span className="font-mono">{t.split("/").pop()}</span>
          {dirty.has(t) ? <span className="h-2 w-2 rounded-full bg-warn group-hover:hidden" aria-label="unsaved" /> : null}
          <button className={clsx("icon-btn !h-4 !w-4", dirty.has(t) ? "hidden group-hover:inline-flex" : "")} aria-label={`Close ${t}`} onClick={(e) => { e.stopPropagation(); closeTab(t); }}><X className="h-3 w-3" /></button>
        </div>
      ))}
      <div className="ml-auto flex shrink-0 items-center gap-0.5 px-1">
        {active && git?.initialized && (
          <button className="icon-btn" onClick={() => showDiff(active, false)} title="Compare with last commit" aria-label="Compare with last commit"><GitCompare className="h-3.5 w-3.5" /></button>
        )}
        <button className="icon-btn" onClick={() => (splitPath ? closeSplit() : active && setSplitPath(active))} disabled={!active && !splitPath}
          title={splitPath ? "Close split editor (Ctrl+\\)" : "Split editor right (Ctrl+\\)"} aria-label={splitPath ? "Close split editor" : "Split editor right"} aria-pressed={!!splitPath}>
          <Columns2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );

  const crumbs = active ? (
    <nav className="flex h-6 shrink-0 items-center gap-0.5 overflow-hidden border-b border-line/60 bg-[#0e1118] px-3 text-[11px] text-mute" aria-label="Breadcrumbs">
      {active.split("/").map((seg, i, arr) => (
        <span key={i} className="flex items-center gap-0.5">
          {i > 0 && <ChevronRight className="h-3 w-3 opacity-60" aria-hidden />}
          <span className={clsx(i === arr.length - 1 && "text-ink")}>{seg}</span>
        </span>
      ))}
      {currentSymbol && (
        <>
          <ChevronRight className="h-3 w-3 opacity-60" aria-hidden />
          <button className="truncate text-accent2 hover:underline" onClick={() => setPalette({ open: true, initial: "@" })} title="Go to symbol (Ctrl+T)">
            {currentSymbol.kind === "class" ? "◇" : "ƒ"} {currentSymbol.name}
          </button>
        </>
      )}
      {!canEdit && <span className="ml-auto rounded border border-line px-1.5 text-[10px]">View only</span>}
    </nav>
  ) : null;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg">
      <NetworkBanner />
      {/* Header */}
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-bg2 px-2">
        <Link href="/projects" className="icon-btn" aria-label="Back to projects" title="Back to projects"
          onClick={async (e) => {
            if (!dirty.size) return;
            e.preventDefault();
            if (await confirm({ title: "Leave with unsaved changes?", message: `${dirty.size} file(s) have unsaved changes.`, confirmLabel: "Save and leave" })) { await saveAll(); router.push("/projects"); }
          }}><ArrowLeft className="h-4 w-4" /></Link>
        <Link href="/dashboard" aria-label="Dashboard"><Logo size={22} withText={false} /></Link>
        <button className="truncate text-sm font-medium hover:text-accent disabled:hover:text-ink" title={role === "owner" ? "Rename project" : project?.name} disabled={role !== "owner"} onClick={async () => {
          const name = await prompt({ title: "Rename project", label: "Name", initial: project?.name });
          if (name) { const p = await patch<Project>(`/projects/${id}`, { name }); setProject((cur) => ({ ...p, role: cur?.role ?? p.role })); }
        }}>{project?.name || "…"}</button>
        {project && <span className="chip hidden sm:inline-flex">{LANGUAGE_LABEL[project.language] || project.language}</span>}
        {project && role !== "owner" && <span className="chip hidden capitalize sm:inline-flex" title="Your access to this shared project">{role}</span>}
        <button className="mx-auto hidden h-7 w-full max-w-sm items-center gap-2 rounded-md border border-line bg-bg px-2 text-xs text-mute hover:border-accent/60 hover:text-ink md:flex"
          onClick={() => setPalette({ open: true, initial: "" })} aria-label="Search files and commands">
          <Search className="h-3.5 w-3.5" /> Search files, symbols, commands
          <kbd className="ml-auto rounded border border-line px-1 font-mono text-[10px]">Ctrl+P</kbd>
        </button>
        <div className="ml-auto flex items-center gap-1 md:ml-0">
          <div className="hidden items-center rounded-md border border-line text-[11px] md:flex" role="group" aria-label="Run on">
            <button className={clsx("rounded-l-md px-2 py-1", runTarget === "browser" ? "bg-card2 text-ink" : "text-mute")} onClick={() => setRunTarget("browser")}>Browser</button>
            <button className={clsx("rounded-r-md px-2 py-1", runTarget === "server" ? "bg-card2 text-ink" : "text-mute", (!serverExec || !canEdit) && "opacity-40")} disabled={!serverExec || !canEdit}
              title={!canEdit ? "Viewers can only run code in their browser" : serverExec ? "Run in the isolated server sandbox" : "No server sandbox on this deployment"} onClick={() => setRunTarget("server")}>Server</button>
          </div>
          <button className="btn-primary btn-sm" onClick={() => active && runPath(active)} disabled={!active || running} title="Run the open file (F5)">
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />} Run
          </button>
          <button className="btn-secondary btn-sm" onClick={() => runGuard()} disabled={!active || guardBusy} title="Ask the AI to look for bugs in this file (Ctrl+Shift+G)">
            {guardBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />} <span className="hidden lg:inline">Hive Guard</span>
          </button>
          {canEdit && <button className="icon-btn" onClick={saveAll} disabled={!dirty.size} aria-label="Save all" title="Save all (Ctrl+S saves the current file)"><Save className="h-4 w-4" /></button>}
          {canEdit && (
            <label className="icon-btn cursor-pointer" title="Upload a .zip or a file" aria-label="Upload">
              <Upload className="h-4 w-4" />
              <input type="file" className="hidden" onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                try { const r = await upload<{ files: number; skipped: string[] }>(`/projects/${id}/upload`, f); toast(`Uploaded ${r.files} file(s)${r.skipped.length ? `, skipped ${r.skipped.length}` : ""}`); syncFromServer(); }
                catch (err) { toast((err as Error).message, "bad"); }
              }} />
            </label>
          )}
          <a className="icon-btn" href={`/api/projects/${id}/download`} aria-label="Download project" title="Download as .zip"><Download className="h-4 w-4" /></a>
          <button className="icon-btn" aria-label="Back up to Google Drive" title="Back up to Google Drive" onClick={backupToDrive}><CloudUpload className="h-4 w-4" /></button>
          <button className="icon-btn" aria-label="Command palette" title="Command palette (Ctrl+Shift+P)" onClick={() => setPalette({ open: true, initial: ">" })}><CommandIcon className="h-4 w-4" /></button>
          <button className="icon-btn" aria-label="Keyboard shortcuts" title="Shortcuts & tips" onClick={() => setKeysOpen(true)}><Keyboard className="h-4 w-4" /></button>
          <button className="icon-btn" onClick={() => setRightOpen(!rightOpen)} aria-label="Toggle AI panel" title="Toggle AI panel">{rightOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}</button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Activity bar */}
        <nav className="flex w-11 shrink-0 flex-col items-center gap-0.5 border-r border-line bg-bg2 py-1.5 max-md:hidden" aria-label="Views">
          {VIEWS.map(({ key, label, icon: Icon, keys }) => (
            <button key={key} onClick={() => showView(key)} title={keys ? `${label} (${keys})` : label} aria-label={label} aria-pressed={leftOpen && leftView === key}
              className={clsx("relative flex h-10 w-10 items-center justify-center rounded-md text-mute hover:bg-card2 hover:text-ink",
                leftOpen && leftView === key && "bg-card2 text-ink before:absolute before:left-[-6px] before:h-6 before:w-0.5 before:rounded before:bg-accent")}>
              <Icon className="h-[18px] w-[18px]" />
              {key === "git" && gitChanges > 0 && <span className="absolute right-1 top-1 rounded-full bg-accent px-1 text-[9px] font-semibold leading-3 text-white">{gitChanges > 99 ? "99+" : gitChanges}</span>}
              {key === "debug" && breakpoints.length > 0 && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-bad" aria-hidden />}
            </button>
          ))}
          <button className="mt-auto flex h-10 w-10 items-center justify-center rounded-md text-mute hover:bg-card2 hover:text-ink" onClick={() => setSettingsOpen(true)} title="Editor settings" aria-label="Editor settings">
            <Settings2 className="h-[18px] w-[18px]" />
          </button>
        </nav>

        {/* Side bar */}
        {leftOpen && (
          <>
            <aside style={{ width: leftWidth }} className="flex shrink-0 flex-col border-r border-line bg-bg2/60 max-md:hidden" aria-label={VIEWS.find((v) => v.key === leftView)?.label}>
              {leftView === "files" && (
                <>
                  <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-2">
                    <h2 className="text-[11px] font-semibold uppercase tracking-wide text-mute">Explorer</h2>
                    {canEdit && (
                      <div className="ml-auto flex">
                        <button className="icon-btn" onClick={() => createEntry("", false)} aria-label="New file" title="New file"><FilePlus2 className="h-4 w-4" /></button>
                        <button className="icon-btn" onClick={() => createEntry("", true)} aria-label="New folder" title="New folder"><FolderPlus className="h-4 w-4" /></button>
                      </div>
                    )}
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto p-1">
                    <FileTree files={files} active={active} dirty={dirty} onOpen={(p) => openFile(p)} onCreate={createEntry} onRename={renameEntry} onDelete={deleteEntry} />
                  </div>
                </>
              )}
              {leftView === "search" && (
                <>
                  <div className="flex h-9 shrink-0 items-center border-b border-line px-2">
                    <h2 className="text-[11px] font-semibold uppercase tracking-wide text-mute">Search</h2>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto p-2">
                    <div className="flex gap-1">
                      <input className="input !py-1.5 text-xs" placeholder="Search all files…" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} autoFocus aria-label="Search in project" />
                      <button className={clsx("rounded-md border px-1.5 font-mono text-[11px]", searchOpts.regex ? "border-accent text-ink" : "border-line text-mute")}
                        onClick={() => setSearchOpts((o) => ({ ...o, regex: !o.regex }))} aria-pressed={searchOpts.regex} title="Use regular expression">.*</button>
                    </div>
                    <p className="mt-1 px-1 text-[10px] text-mute">Replace inside a file: Ctrl+H. Symbols, chats and history: Ctrl+P then @, or the global search page.</p>
                    <ul className="mt-2 space-y-0.5">
                      {searchHits.map((h, i) => (
                        <li key={i}>
                          <button className="w-full rounded px-1.5 py-1 text-left hover:bg-card2" onClick={() => openFile(h.path, h.line)}>
                            <div className="truncate font-mono text-[11px] text-accent2">{h.path}:{h.line}</div>
                            <div className="truncate font-mono text-[11px] text-mute">{h.text}</div>
                          </button>
                        </li>
                      ))}
                      {searchQ.length >= 2 && searchHits.length === 0 && <li className="px-1 text-xs text-mute">No matches.</li>}
                    </ul>
                  </div>
                </>
              )}
              {leftView === "git" && <GitPanel projectId={id} role={role} refreshKey={historyKey} onFilesChanged={() => { syncFromServer(); loadGit(); }} onShowDiff={showDiff} onShowCommit={showCommit} />}
              {leftView === "debug" && (
                <DebugPanel projectId={id} activePath={active} stdin={stdin} breakpoints={breakpoints} refreshKey={runsKey}
                  collectPython={() => collectText((p) => p.endsWith(".py") || /\.(txt|csv|json)$/.test(p))}
                  onHighlight={onDebugHighlight} onOpen={(p, l) => openFile(p, l)} />
              )}
              {leftView === "bot" && <BotPanel projectId={id} role={role} />}
              {leftView === "deploy" && project && (
                <DeployPanel projectId={id} role={role} settings={project.settings || {}} onSettings={(s) => setProject((p) => (p ? { ...p, settings: s } : p))} />
              )}
              {leftView === "data" && <DataPanel projectId={id} onOpen={(p, l) => openFile(p, l)} />}
              {leftView === "insights" && <InsightsPanel projectId={id} role={role} activePath={active} onOpen={(p, l) => openFile(p, l)} onFilesChanged={syncFromServer} />}
              {leftView === "env" && <EnvPanel projectId={id} role={role} />}
            </aside>
            <div className="w-1 shrink-0 cursor-col-resize bg-line/40 hover:bg-accent max-md:hidden" onMouseDown={drag("left")} role="separator" aria-orientation="vertical" aria-label="Resize side bar" />
          </>
        )}

        {/* Center: editor + bottom panel */}
        <section className="flex min-w-0 flex-1 flex-col">
          {tabStrip}
          {crumbs}
          <div className="flex min-h-0 flex-1">
            <div className="relative min-h-0 min-w-0 flex-1">
              <Editor
                theme="hive-dark"
                onMount={onMount}
                keepCurrentModel
                loading={<div className="flex h-full items-center justify-center text-mute"><Spinner /> <span className="ml-2 text-sm">Loading editor…</span></div>}
                options={editorOptions}
              />
              {!active && editorReady && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#0e1118]">
                  <div className="max-w-sm text-center text-sm text-mute">
                    <Sparkles className="mx-auto mb-3 h-7 w-7 text-accent" />
                    <p className="text-ink">Open a file from the explorer to start.</p>
                    <ul className="mt-3 space-y-1 text-left text-xs">
                      <li>• <kbd className="text-ink">Ctrl+P</kbd> finds any file, <kbd className="text-ink">Ctrl+Shift+P</kbd> runs any command.</li>
                      <li>• Errors are underlined as you type. Press <kbd className="text-ink">Ctrl+.</kbd> on one for an AI fix.</li>
                      <li>• Grey ghost text is an AI suggestion: <kbd className="text-ink">Tab</kbd> accepts it.</li>
                      <li>• Write <code className="text-ink"># hive: add a score counter</code> and press <kbd className="text-ink">Ctrl+Enter</kbd>.</li>
                      <li>• <kbd className="text-ink">F5</kbd> runs, <kbd className="text-ink">F9</kbd> sets a breakpoint for the time-travel debugger.</li>
                    </ul>
                  </div>
                </div>
              )}
            </div>
            {splitPath && (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-line">
                <div className="flex h-7 shrink-0 items-center gap-2 border-b border-line bg-bg2/40 px-2 text-xs">
                  <Columns2 className="h-3.5 w-3.5 text-mute" aria-hidden />
                  <select className="min-w-0 flex-1 truncate bg-transparent font-mono text-xs text-ink outline-none" value={splitPath} onChange={(e) => setSplitPath(e.target.value)} aria-label="File in split editor">
                    {files.filter((f) => !f.is_dir).map((f) => <option key={f.path} value={f.path}>{f.path}</option>)}
                  </select>
                  {dirty.has(splitPath) && <span className="h-2 w-2 rounded-full bg-warn" aria-label="unsaved" />}
                  <button className="icon-btn !h-5 !w-5" onClick={closeSplit} aria-label="Close split editor" title="Close split editor"><X className="h-3 w-3" /></button>
                </div>
                <div className="min-h-0 flex-1">
                  <Editor theme="hive-dark" onMount={onSplitMount} keepCurrentModel options={editorOptions}
                    loading={<div className="flex h-full items-center justify-center text-mute"><Spinner /></div>} />
                </div>
              </div>
            )}
          </div>
          <div className="h-1 shrink-0 cursor-row-resize bg-line/60 hover:bg-accent" onMouseDown={drag("bottom")} role="separator" aria-orientation="horizontal" aria-label="Resize bottom panel" />
          <div style={{ height: bottomH }} className="shrink-0">
            <BottomPanel
              tab={bottomTab} setTab={setBottomTab} lines={term} onClear={clearSession} onCommand={terminalCommand}
              running={running} onStop={stopRun}
              stdin={stdin} setStdin={setStdin} problems={problems} onJump={(p) => openFile(p.path, p.line)}
              testCommand={testCommand} setTestCommand={setTestCommand} onRunTests={runTests} testResult={testResult}
              serverExec={serverExec}
              sessions={sessions} activeSession={activeSession} onSession={setActiveSession} onNewSession={newSession} onCloseSession={closeSession}
              preview={
                <PreviewPane projectId={id} role={role} previewDoc={previewDoc} previewKey={previewKey} onRefreshInstant={() => renderPreview(previewPath)}
                  instantLogs={previewLogs} hasHtml={files.some((f) => /\.html?$/i.test(f.path))} />
              }
            />
          </div>
          {/* Status bar */}
          <footer className="flex h-6 shrink-0 items-center gap-3 overflow-hidden whitespace-nowrap border-t border-line bg-bg2 px-3 text-[11px] text-mute">
            {git?.initialized && (
              <button className="flex items-center gap-1 hover:text-ink" onClick={() => openView("git")} title="Source control">
                <GitBranch className="h-3 w-3" /> {git.branch || "no branch"}{gitChanges ? ` • ${gitChanges}` : ""}{git.ahead ? ` ↑${git.ahead}` : ""}{git.behind ? ` ↓${git.behind}` : ""}
              </button>
            )}
            <button className={clsx("flex items-center gap-1 hover:text-ink", errors ? "text-bad" : "")} onClick={() => setBottomTab("problems")}>
              ⨯ {errors} ⚠ {warnings}
            </button>
            {breakpoints.length > 0 && <button className="hover:text-ink" onClick={() => openView("debug")}>● {breakpoints.length} breakpoint{breakpoints.length > 1 ? "s" : ""}</button>}
            {activeLang && <span>{activeLang}</span>}
            {active && <span>Ln {cursor.line}, Col {cursor.col}</span>}
            <span>{!canEdit ? "View only" : dirty.size ? `${dirty.size} unsaved` : "All saved"}</span>
            {aiStatus && <span className="truncate text-warn" title={aiStatus}>{aiStatus}</span>}
            <button className="ml-auto hover:text-ink" onClick={() => savePrefs({ wordWrap: !ed.wordWrap })} title="Toggle word wrap (Alt+Z)">Wrap {ed.wordWrap ? "on" : "off"}</button>
            <button className="flex items-center gap-1 hover:text-ink" onClick={() => savePrefs({ autocomplete: !pref("autocomplete", true) }).then(() => toast(`AI autocomplete ${pref("autocomplete", true) ? "off" : "on"}`, "info"))} title="Toggle AI autocomplete">
              <Sparkles className="h-3 w-3" /> Autocomplete {pref("autocomplete", true) && ext("hive.ai-autocomplete") ? "on" : "off"}
            </button>
            <span className="hidden capitalize xl:inline">{user.skill_level || ""}</span>
          </footer>
        </section>

        {/* Right: assistant / agent / history */}
        {rightOpen && (
          <>
            <div className="w-1 shrink-0 cursor-col-resize bg-line/60 hover:bg-accent max-lg:hidden" onMouseDown={drag("right")} role="separator" aria-orientation="vertical" aria-label="Resize AI panel" />
            <aside style={{ width: rightWidth }} className="flex shrink-0 flex-col border-l border-line bg-bg2/40 max-lg:fixed max-lg:inset-y-11 max-lg:right-0 max-lg:z-30 max-lg:bg-bg2">
              <div className="flex shrink-0 border-b border-line" role="tablist" aria-label="AI panel">
                {([["assistant", "Assistant", MessageSquare], ["agent", "Agent", Bot], ["history", "History", History]] as const).map(([k, label, Icon]) => (
                  <button key={k} role="tab" aria-selected={rightTab === k} onClick={() => setRightTab(k)}
                    className={clsx("-mb-px flex flex-1 items-center justify-center gap-1.5 border-b-2 py-2 text-xs", rightTab === k ? "border-accent text-ink" : "border-transparent text-mute hover:text-ink")}>
                    <Icon className="h-3.5 w-3.5" /> {label}
                  </button>
                ))}
              </div>
              <div className="min-h-0 flex-1">
                <div className={clsx("h-full", rightTab !== "assistant" && "hidden")}>
                  <ChatPanel conversationId={convId} ensureConversation={ensureConversation} getContext={getContext} onInsert={insertAtCursor} compact />
                </div>
                <div className={clsx("h-full", rightTab !== "agent" && "hidden")}>
                  <AgentPanel projectId={id} role={role} liveEvent={liveEvent} onFilesChanged={syncFromServer} seedRequest={agentSeed} />
                </div>
                {rightTab === "history" && <HistoryPanel projectId={id} activePath={active} refreshKey={historyKey} onReverted={syncFromServer} role={role} />}
              </div>
            </aside>
          </>
        )}
      </div>

      <CommandPalette open={palette.open} initial={palette.initial} onClose={() => { setPalette({ open: false, initial: "" }); editorRef.current?.focus(); }}
        commands={commands} files={files.filter((f) => !f.is_dir).map((f) => f.path)} onOpenFile={(p, l) => openFile(p, l)} searchSymbols={searchSymbols} />

      <EditorSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} prefs={ed} onChange={(p) => savePrefs(p as Record<string, unknown>)} />

      {/* Diff / compare viewer */}
      <Modal open={!!diffView} onClose={() => setDiffView(null)} title={diffView?.title || ""} wide>
        {diffView?.loading && <div className="flex items-center gap-2 text-sm text-mute"><Spinner /> Loading…</div>}
        {diffView?.note && <p className="mb-2 text-xs text-mute">{diffView.note}</p>}
        {diffView?.files && diffView.files.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-1.5 text-[11px]">
            {diffView.files.map((f) => (
              <li key={f.path} className="rounded border border-line px-1.5 py-0.5 font-mono">
                {f.path} <span className="text-ok">+{f.added ?? "bin"}</span> <span className="text-bad">−{f.removed ?? "bin"}</span>
              </li>
            ))}
          </ul>
        )}
        {diffView?.patch !== undefined && <PatchView patch={diffView.patch} className="max-h-[60vh]" />}
        {diffView?.original !== undefined && diffView.modified !== undefined && (
          <div className="h-[60vh] overflow-hidden rounded-lg border border-line">
            <SafeDiffEditor original={diffView.original} modified={diffView.modified} language={languageFor(diffView.path || "")} theme="hive-dark"
              options={{ readOnly: true, minimap: { enabled: false }, fontSize: 13, renderSideBySide: true, automaticLayout: true }} />
          </div>
        )}
      </Modal>

      {/* AI quick fix review */}
      <Modal open={!!fix} onClose={() => setFix(null)} title={fix ? `Fix with Hive AI · ${fix.path}` : ""} wide>
        {fix && !fix.fixed && !fix.explanation && <div className="flex items-center gap-2 text-sm text-mute"><Spinner /> Hive is working out a fix…</div>}
        {fix?.explanation && <div className="mb-3 text-sm"><Markdown text={fix.explanation} /></div>}
        {fix?.fixed && (
          <>
            <div className="h-[50vh] overflow-hidden rounded-lg border border-line">
              <SafeDiffEditor original={fix.original} modified={fix.fixed} language={languageFor(fix.path)} theme="hive-dark" options={{ readOnly: true, minimap: { enabled: false }, fontSize: 13, renderSideBySide: false }} />
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setFix(null)}>Discard</button>
              <button className="btn-primary" disabled={!canEdit} onClick={() => {
                const m = monacoRef.current;
                const model = m?.editor.getModel(uriFor(m!, fix.path));
                if (model && fix.fixed) {
                  model.pushEditOperations([], [{ range: model.getFullModelRange(), text: fix.fixed }], () => null);
                  toast("Fix applied. Ctrl+Z undoes it.");
                }
                setFix(null);
              }}>Apply fix</button>
            </div>
          </>
        )}
      </Modal>

      <Modal open={!!explain} onClose={() => setExplain(null)} title="What does this problem mean?">
        {explain && (
          <div className="text-sm">
            <p className="font-medium">{explain.message}</p>
            {explain.hint && <p className="mt-2 text-mute">💡 {explain.hint}</p>}
            {explain.detail ? <div className="mt-3 max-h-80 overflow-auto"><Markdown text={explain.detail} /></div> : (
              <button className="btn-secondary mt-4" onClick={explainMore} disabled={explain.loading}>{explain.loading ? <Spinner /> : <Sparkles className="h-4 w-4" />} Explain it in plain English</button>
            )}
          </div>
        )}
      </Modal>

      <Modal open={keysOpen} onClose={() => setKeysOpen(false)} title="Shortcuts & superpowers">
        <ul className="max-h-[60vh] space-y-2 overflow-y-auto text-sm">
          {[
            ["Ctrl/⌘ + Shift + P", "Command palette (every Hive action)"],
            ["Ctrl/⌘ + P", "Go to file (type : for a line, @ for a symbol)"],
            ["Ctrl/⌘ + T", "Go to a symbol anywhere in the project"],
            ["Ctrl/⌘ + S", "Save (auto-save is on by default)"],
            ["F5", "Run the open file"],
            ["F9", "Toggle a breakpoint (or click left of the line numbers)"],
            ["Ctrl/⌘ + \\", "Split the editor"],
            ["Ctrl/⌘ + B", "Show or hide the side bar"],
            ["Alt + Z", "Word wrap"],
            ["Tab", "Accept the grey AI suggestion"],
            ["Ctrl/⌘ + Enter", "On a comment line: write the code it describes"],
            ["Ctrl/⌘ + .", "On a problem: Fix with Hive AI / Explain"],
            ["Ctrl/⌘ + Shift + G", "Hive Guard AI bug check for this file"],
            ["Ctrl/⌘ + Shift + F", "Search the whole project"],
            ["Ctrl/⌘ + Shift + H / D / E", "Git, Run & Debug, Explorer"],
            ["Ctrl/⌘ + F / H", "Find / replace in this file"],
            ["Ctrl/⌘ + D", "Add the next match to the selection (multi-cursor)"],
            ["Alt + Click", "Add another cursor"],
            ["Shift + Alt + F", "Format the document"],
            ["F1", "Every built-in editor action"],
            ["Type ul>li*3 + Tab", "Emmet in HTML and CSS"],
          ].map(([k, v]) => (
            <li key={k} className="flex justify-between gap-4"><kbd className="shrink-0 rounded border border-line bg-bg2 px-1.5 font-mono text-xs">{k}</kbd><span className="text-right text-mute">{v}</span></li>
          ))}
        </ul>
        <button className="btn-secondary mt-4 w-full" onClick={() => { setKeysOpen(false); setRightOpen(true); setRightTab("agent"); setAgentSeed("Explain how this project works and suggest improvements"); }}>
          <Bot className="h-4 w-4" /> Ask the agent to tour this project
        </button>
      </Modal>
    </div>
  );
}
