"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import clsx from "clsx";
import Editor, { DiffEditor, loader, type OnMount } from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import {
  ArrowLeft,
  Bot,
  CloudUpload,
  Download,
  FilePlus2,
  Files,
  FolderPlus,
  History,
  Keyboard,
  Loader2,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { get, openSocket, patch, post, put, del, upload } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { languageFor, LANGUAGE_LABEL } from "@/lib/format";
import type { Diagnostic, Project, ProjectFile, User } from "@/lib/types";
import { Logo, Modal, PageLoader, Spinner, useDialogs } from "@/components/ui";
import { Markdown } from "@/components/Markdown";
import { ChatPanel } from "@/features/chat/ChatPanel";
import { AgentPanel } from "@/features/workspace/AgentPanel";
import { BottomPanel, type BottomTab, type Problem, type TermLine } from "@/features/workspace/BottomPanel";
import { computeDiagnostics, toMarkers } from "@/features/workspace/diagnostics";
import { FileTree } from "@/features/workspace/FileTree";
import { HistoryPanel } from "@/features/workspace/HistoryPanel";
import { commentInstruction, hiveHandlers, setupMonaco } from "@/features/workspace/monacoSetup";
import { BROWSER_RUNNABLE, buildPreview, runInBrowser } from "@/features/workspace/runner";

loader.config({ paths: { vs: "/monaco/vs" } });

type MonacoNS = typeof Monaco;
type RightTab = "assistant" | "agent" | "history";
const uriFor = (m: MonacoNS, path: string) => m.Uri.parse(`file:///${path}`);
const pathOf = (uri: Monaco.Uri) => decodeURIComponent(uri.path.replace(/^\//, ""));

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
  const [leftMode, setLeftMode] = useState<"files" | "search">("files");
  const [searchQ, setSearchQ] = useState("");
  const [searchHits, setSearchHits] = useState<{ path: string; line: number; text: string }[]>([]);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightTab>("assistant");
  const [rightWidth, setRightWidth] = useState(400);
  const [bottomH, setBottomH] = useState(240);
  const [bottomTab, setBottomTab] = useState<BottomTab>("terminal");
  const [term, setTerm] = useState<TermLine[]>([]);
  const [running, setRunning] = useState(false);
  const [stdin, setStdin] = useState("");
  const [runTarget, setRunTarget] = useState<"browser" | "server">("browser");
  const [serverExec, setServerExec] = useState(false);
  const [testCommand, setTestCommand] = useState("pytest -q");
  const [testResult, setTestResult] = useState<{ passed: boolean; output: string; where: string } | null>(null);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState(0);
  const [previewLogs, setPreviewLogs] = useState<{ level: string; text: string }[]>([]);
  const [convId, setConvId] = useState<string | null>(null);
  const [liveEvent, setLiveEvent] = useState<{ run_id: string; seq: number } | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [guardBusy, setGuardBusy] = useState(false);
  const [fix, setFix] = useState<{ path: string; explanation: string; original: string; fixed: string | null } | null>(null);
  const [explain, setExplain] = useState<{ message: string; hint?: string; detail?: string; loading?: boolean } | null>(null);
  const [aiStatus, setAiStatus] = useState<string | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  const [agentSeed, setAgentSeed] = useState<string | null>(null);

  const monacoRef = useRef<MonacoNS | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const saved = useRef(new Map<string, string>());
  const lintTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelRun = useRef<(() => void) | null>(null);
  const execRunId = useRef<string | null>(null);
  const fileCache = useRef(new Map<string, string>());
  const activeRef = useRef<string | null>(null);
  activeRef.current = active;

  const prefs = useMemo(() => (user?.preferences || {}) as Record<string, unknown>, [user]);
  const pref = useCallback((k: string, def: boolean) => (prefs[k] === undefined ? def : Boolean(prefs[k])), [prefs]);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const log = useCallback((text: string, stream: TermLine["stream"] = "system") => setTerm((t) => [...t.slice(-1500), { stream, text }]), []);

  // ------------------------------------------------------------------ loading
  const loadFiles = useCallback(async () => {
    const f = await get<ProjectFile[]>(`/projects/${id}/files`);
    setFiles(f);
    return f;
  }, [id]);

  useEffect(() => {
    if (!loading && !user) router.replace(`/login?next=/workspace/${id}`);
  }, [loading, user, router, id]);

  useEffect(() => {
    if (!user) return;
    localStorage.setItem("hive:lastProject", id);
    get<Project>(`/projects/${id}`).then(setProject).catch(() => router.replace("/projects"));
    loadFiles().catch(() => undefined);
    get<{ server_execution: boolean }>("/execution/status").then((s) => { setServerExec(s.server_execution); if (s.server_execution) setRunTarget("server"); }).catch(() => undefined);
  }, [id, user, loadFiles, router]);

  // Live events (agent progress + sandbox output) over WebSocket
  useEffect(() => {
    if (!user) return;
    let close: (() => void) | null = null;
    let seq = 0;
    openSocket(`project:${id}`, (ev) => {
      if (ev.type === "agent_event") setLiveEvent({ run_id: String(ev.run_id), seq: ++seq });
      if (ev.type === "exec_output" && ev.run_id === execRunId.current) {
        setTerm((t) => [...t, { stream: ev.stream === "stderr" ? "stderr" : "stdout", text: String(ev.data) }]);
      }
    }).then((c) => (close = c)).catch(() => undefined);
    return () => close?.();
  }, [id, user]);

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
      const path = pathOf(mk.resource);
      if (path.startsWith("hive-")) continue;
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
    if (!m || !p) return;
    const model = m.editor.getModel(uriFor(m, p));
    if (!model) return;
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
    for (const p of dirty) await save(p);
    if (dirty.size) toast(`Saved ${dirty.size} file(s)`);
  }, [dirty, save, toast]);

  const openFile = useCallback(async (path: string, line?: number) => {
    const m = monacoRef.current;
    const ed = editorRef.current;
    if (!m || !ed) return;
    let model = m.editor.getModel(uriFor(m, path));
    if (!model) {
      try {
        const r = await get<{ content: string | null; binary: boolean }>(`/projects/${id}/file?path=${encodeURIComponent(path)}`);
        if (r.binary || r.content === null) return toast("This is a binary file and can't be edited here.", "info");
        model = m.editor.getModel(uriFor(m, path)) || m.editor.createModel(r.content, languageFor(path), uriFor(m, path));
        saved.current.set(path, r.content);
        lintModel(model);
      } catch (e) {
        return toast((e as Error).message, "bad");
      }
    }
    ed.setModel(model);
    setTabs((t) => (t.includes(path) ? t : [...t, path]));
    setActive(path);
    if (/\.html?$/i.test(path)) { setPreviewPath(path); }
    if (line) {
      ed.revealLineInCenter(line);
      ed.setPosition({ lineNumber: line, column: 1 });
    }
    ed.focus();
  }, [id, lintModel, toast]);

  // Open a sensible first file once the editor is ready.
  const [editorReady, setEditorReady] = useState(false);
  const opened = useRef(false);
  useEffect(() => {
    if (!editorReady || opened.current || files.length === 0) return;
    opened.current = true;
    const pick = ["main.py", "index.html", "index.js", "main.lua", "app.py", "README.md"].find((n) => files.some((f) => f.path === n)) || files.find((f) => !f.is_dir)?.path;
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
    model?.dispose();
    saved.current.delete(path);
    refreshProblems();
  }, [dirty, confirm, refreshProblems]);

  /** After the agent, a revert or an upload: refresh the tree and reload open files that aren't dirty. */
  const syncFromServer = useCallback(async () => {
    const m = monacoRef.current;
    fileCache.current.clear();
    const list = await loadFiles();
    const exists = new Set(list.map((f) => f.path));
    for (const p of [...tabs]) {
      const model = m?.editor.getModel(uriFor(m!, p));
      if (!exists.has(p)) {
        setTabs((t) => t.filter((x) => x !== p));
        model?.dispose();
        if (activeRef.current === p) setActive(null);
        continue;
      }
      if (model && !dirty.has(p)) {
        const r = await get<{ content: string | null }>(`/projects/${id}/file?path=${encodeURIComponent(p)}`);
        if (r.content !== null && r.content !== model.getValue()) {
          model.pushEditOperations([], [{ range: model.getFullModelRange(), text: r.content }], () => null);
          saved.current.set(p, r.content);
          setDirty((d) => { const x = new Set(d); x.delete(p); return x; });
        }
      }
    }
    setHistoryKey((k) => k + 1);
    if (previewPath) renderPreview(previewPath);
  }, [loadFiles, tabs, dirty, id, previewPath, renderPreview]);

  async function createEntry(dir: string, isDir: boolean) {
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
      await loadFiles();
      if (!files.find((f) => f.path === path)?.is_dir) openFile(next);
      setHistoryKey((k) => k + 1);
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  }

  async function deleteEntry(path: string, isDir: boolean) {
    if (!(await confirm({ title: `Delete ${isDir ? "folder" : "file"}?`, message: `${path}${isDir ? " and everything inside it" : ""} will be deleted. You can restore files from the Time machine.`, confirmLabel: "Delete", danger: true }))) return;
    try {
      await del(`/projects/${id}/file?path=${encodeURIComponent(path)}`);
      const m = monacoRef.current;
      for (const t of tabs.filter((t) => t === path || t.startsWith(path + "/"))) {
        m?.editor.getModel(uriFor(m, t))?.dispose();
        setTabs((x) => x.filter((y) => y !== t));
        if (activeRef.current === t) { setActive(null); editorRef.current?.setModel(null); }
      }
      await loadFiles();
      setHistoryKey((k) => k + 1);
      refreshProblems();
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  }

  // ------------------------------------------------------------------ running
  const runPath = useCallback(async (path: string) => {
    if (/\.html?$/i.test(path)) {
      setPreviewPath(path);
      setBottomTab("preview");
      renderPreview(path);
      return;
    }
    if (dirty.size) await saveAll();
    setBottomTab("terminal");
    if (runTarget === "server" && serverExec) {
      log(`$ run ${path}`, "cmd");
      setRunning(true);
      execRunId.current = null;
      try {
        const pending = post<{ run_id: string; exit_code: number; stdout: string; stderr: string; timed_out: boolean; duration_ms: number }>(`/projects/${id}/execute`, { file: path, stdin });
        const r = await pending;
        // Output already streamed over the WebSocket if it was connected; otherwise print it now.
        setTerm((t) => {
          const streamed = t.some((l) => l.stream !== "system" && l.stream !== "cmd" && t.indexOf(l) > t.length - 400);
          const extra: TermLine[] = streamed && execRunId.current === r.run_id ? [] : [...(r.stdout ? [{ stream: "stdout" as const, text: r.stdout }] : []), ...(r.stderr ? [{ stream: "stderr" as const, text: r.stderr }] : [])];
          return [...t, ...extra, { stream: "system", text: r.timed_out ? "⏱ Timed out" : `Exited with code ${r.exit_code} in ${(r.duration_ms / 1000).toFixed(1)}s (sandbox)` }];
        });
        if (/EOFError/.test(r.stderr) && !stdin.trim()) log("💡 Your program asked for input but the Program input box is empty. Type one answer per line there, then press Run again.");
      } catch (e) {
        log((e as Error).message, "stderr");
      } finally {
        setRunning(false);
      }
      return;
    }
    if (!BROWSER_RUNNABLE.test(path)) {
      log(`${path} can't run in the browser. Browser runs support .py, .js and .ts files${serverExec ? "; switch Run on → Server." : "."}`, "stderr");
      return;
    }
    log(`$ run ${path}`, "cmd");
    setRunning(true);
    const ext = path.split(".").pop();
    const all = await collectText((p) => (ext === "py" ? p.endsWith(".py") || /\.(txt|csv|json)$/.test(p) : /\.(js|mjs|cjs|ts|json)$/.test(p)));
    let sawEof = false;
    const { promise, cancel } = runInBrowser(path, all, (e) => {
      if (e.text.includes("EOFError")) sawEof = true;
      setTerm((t) => [...t, { stream: e.stream, text: e.text.replace(/\n$/, "") }]);
    }, { stdin });
    cancelRun.current = cancel;
    const r = await promise;
    cancelRun.current = null;
    setRunning(false);
    log(r.timedOut ? "" : `Exited with code ${r.exitCode} in ${(r.durationMs / 1000).toFixed(1)}s (in your browser)`);
    if (sawEof && !stdin.trim()) log("💡 Your program asked for input but the Program input box is empty. Type one answer per line there, then press Run again.");
  }, [dirty, saveAll, runTarget, serverExec, id, log, renderPreview, collectText, stdin]);

  const runTests = useCallback(async () => {
    if (dirty.size) await saveAll();
    setBottomTab("tests");
    setRunning(true);
    setTestResult(null);
    try {
      if (serverExec) {
        const r = await post<{ exit_code: number; stdout: string; stderr: string; timed_out: boolean }>(`/projects/${id}/execute`, { command: testCommand, kind: "test" });
        setTestResult({ passed: r.exit_code === 0, output: (r.stdout + r.stderr).trim() || "(no output)", where: "server sandbox" });
      } else if (testCommand.trim().startsWith("pytest") || testCommand.includes("-m pytest")) {
        let out = "";
        const all = await collectText((p) => p.endsWith(".py") || /\.(txt|csv|json|ini|toml|cfg)$/.test(p));
        const { promise } = runInBrowser("__tests__.py", all, (e) => { out += e.text; }, { mode: "test", timeoutMs: 60000 });
        const r = await promise;
        setTestResult({ passed: r.exitCode === 0, output: out.trim() || "(no output)", where: "in your browser" });
      } else {
        setTestResult({ passed: false, output: "This server has no code sandbox configured, so only Python tests (pytest) can run, in your browser.", where: "not run" });
      }
      setHistoryKey((k) => k + 1);
    } catch (e) {
      setTestResult({ passed: false, output: (e as Error).message, where: "error" });
    } finally {
      setRunning(false);
    }
  }, [dirty, saveAll, serverExec, id, testCommand, collectText]);

  useEffect(() => {
    if (files.some((f) => /(^|\/)(test_.*|.*_test)\.py$/.test(f.path))) setTestCommand("pytest -q");
    else if (files.some((f) => /\.test\.(js|mjs|cjs)$/.test(f.path))) setTestCommand("node --test");
    else if (files.some((f) => f.path.endsWith(".py"))) setTestCommand("pytest -q");
  }, [files]);

  async function terminalCommand(cmd: string) {
    const [head, ...rest] = cmd.split(/\s+/);
    const arg = rest.join(" ");
    if (head === "clear") return setTerm([]);
    log(`❯ ${cmd}`, "cmd");
    if (head === "help") {
      return log([
        "Built-in commands:",
        "  run <file>     run a file (browser or server, see the Run on switch)",
        "  open <file>    open a file in the editor",
        "  ls             list project files",
        "  cat <file>     print a file",
        "  test           run the tests (Tests tab)",
        "  clear          clear the terminal",
        serverExec ? "Anything else (pytest, python x.py, node x.js, npm test, lua x.lua) runs in the isolated sandbox." : "Server commands are unavailable on this deployment.",
      ].join("\n"));
    }
    if (head === "ls") return log(files.map((f) => (f.is_dir ? f.path + "/" : f.path)).join("\n") || "(empty)");
    if (head === "cat" && arg) {
      try { const r = await get<{ content: string | null }>(`/projects/${id}/file?path=${encodeURIComponent(arg)}`); return log(r.content ?? "(binary file)", "stdout"); }
      catch (e) { return log((e as Error).message, "stderr"); }
    }
    if (head === "open" && arg) return openFile(arg);
    if (head === "run") return runPath(arg || active || "");
    if (head === "test") return runTests();
    if (!serverExec) {
      if ((head === "python" || head === "python3" || head === "node") && arg) return runPath(arg);
      return log("This deployment has no server sandbox. Use run <file> to run Python/JS/TS in your browser.", "stderr");
    }
    if (dirty.size) await saveAll();
    setRunning(true);
    try {
      const r = await post<{ run_id: string; exit_code: number; stdout: string; stderr: string; timed_out: boolean; duration_ms: number }>(`/projects/${id}/execute`, { command: cmd, stdin });
      if (r.stdout) log(r.stdout.replace(/\n$/, ""), "stdout");
      if (r.stderr) log(r.stderr.replace(/\n$/, ""), "stderr");
      log(r.timed_out ? "⏱ Timed out" : `Exited with code ${r.exit_code} in ${(r.duration_ms / 1000).toFixed(1)}s`);
    } catch (e) {
      log((e as Error).message, "stderr");
    } finally {
      setRunning(false);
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
    hiveHandlers.autocompleteEnabled = () => prefsRef.current.autocomplete === undefined ? true : Boolean(prefsRef.current.autocomplete);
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

  // ----------------------------------------------------------------- editor
  const onMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco as unknown as MonacoNS;
    setupMonaco(monaco as unknown as MonacoNS);
    monaco.editor.setTheme("hive-dark");
    monaco.editor.onDidChangeMarkers(() => refreshProblems());
    editor.onDidChangeCursorPosition((e) => setCursor({ line: e.position.lineNumber, col: e.position.column }));
    editor.onDidChangeModelContent(() => {
      const model = editor.getModel();
      if (!model) return;
      const path = pathOf(model.uri);
      const isDirty = model.getValue() !== saved.current.get(path);
      setDirty((d) => {
        if (d.has(path) === isDirty) return d;
        const x = new Set(d);
        if (isDirty) x.add(path); else x.delete(path);
        return x;
      });
      monaco.editor.setModelMarkers(model, "hive-ai", []); // AI findings are for the old text
      lintModel(model as unknown as Monaco.editor.ITextModel);
      schedulePreviewRef.current();
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
      if (prefsRef.current.autoSave === undefined || prefsRef.current.autoSave) {
        autosaveTimer.current = setTimeout(() => { if (isDirty) saveRef.current(path); }, 1500);
      }
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current());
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
          const code = r.code.split("\n").map((l) => (l.trim() ? indent + l.replace(/^\s{0}/, "") : l)).join("\n");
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
    setEditorReady(true);
  };

  useEffect(() => {
    editorRef.current?.updateOptions({
      fontSize: Number(prefs.fontSize || 14),
      tabSize: Number(prefs.tabSize || 4),
      minimap: { enabled: pref("minimap", false) },
    });
  }, [prefs, pref]);

  // Global shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
      if (e.key === "F5") { e.preventDefault(); if (active) runPath(active); }
      if (mod && e.shiftKey && e.key.toLowerCase() === "f") { e.preventDefault(); setLeftMode("search"); }
    };
    window.addEventListener("keydown", onKey);
    const beforeUnload = (e: BeforeUnloadEvent) => { if (dirty.size) { e.preventDefault(); } };
    window.addEventListener("beforeunload", beforeUnload);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("beforeunload", beforeUnload); };
  }, [save, active, runPath, dirty]);

  // ---------------------------------------------------------- project search
  useEffect(() => {
    if (leftMode !== "search" || searchQ.trim().length < 2) { setSearchHits([]); return; }
    const t = setTimeout(() => get<typeof searchHits>(`/projects/${id}/search?q=${encodeURIComponent(searchQ)}`).then(setSearchHits).catch(() => setSearchHits([])), 300);
    return () => clearTimeout(t);
  }, [searchQ, leftMode, id]);

  // ----------------------------------------------------------- chat context
  const ensureConversation = useCallback(async () => {
    const c = await post<{ id: string }>("/conversations", { title: `${project?.name || "Project"} chat`, project_id: id });
    setConvId(c.id);
    return c.id;
  }, [id, project]);

  const getContext = useCallback(() => {
    const ed = editorRef.current;
    const model = ed?.getModel();
    if (!ed || !model || !activeRef.current) return null;
    const sel = ed.getSelection();
    const selection = sel && !sel.isEmpty() ? model.getValueInRange(sel) : undefined;
    return { file_path: activeRef.current, file_content: model.getValue().slice(0, 40000), selection };
  }, []);

  const insertAtCursor = useCallback((code: string) => {
    const ed = editorRef.current;
    const m = monacoRef.current;
    if (!ed || !m || !ed.getModel()) return toast("Open a file first.", "info");
    const sel = ed.getSelection()!;
    ed.executeEdits("hive-insert", [{ range: sel, text: code, forceMoveMarkers: true }]);
    ed.focus();
    toast("Inserted into " + activeRef.current);
  }, [toast]);

  // --------------------------------------------------------------- resizing
  const drag = (kind: "bottom" | "right") => (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY, startX = e.clientX, h0 = bottomH, w0 = rightWidth;
    const move = (ev: MouseEvent) => {
      if (kind === "bottom") setBottomH(Math.min(Math.max(h0 + (startY - ev.clientY), 90), window.innerHeight - 200));
      else setRightWidth(Math.min(Math.max(w0 + (startX - ev.clientX), 300), 720));
    };
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  if (loading || !user) return <PageLoader />;

  const errors = problems.filter((p) => p.severity === "error").length;
  const warnings = problems.filter((p) => p.severity === "warning").length;
  const activeLang = active ? languageFor(active) : null;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg">
      {/* Header */}
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-bg2 px-2">
        <Link href="/projects" className="icon-btn" aria-label="Back to projects" title="Back to projects"><ArrowLeft className="h-4 w-4" /></Link>
        <Link href="/dashboard" aria-label="Dashboard"><Logo size={22} withText={false} /></Link>
        <button className="truncate text-sm font-medium hover:text-accent" title="Rename project" onClick={async () => {
          const name = await prompt({ title: "Rename project", label: "Name", initial: project?.name });
          if (name) { const p = await patch<Project>(`/projects/${id}`, { name }); setProject(p); }
        }}>{project?.name || "…"}</button>
        {project && <span className="chip hidden sm:inline-flex">{LANGUAGE_LABEL[project.language] || project.language}</span>}
        <div className="ml-auto flex items-center gap-1">
          <div className="hidden items-center rounded-md border border-line text-[11px] md:flex" role="group" aria-label="Run on">
            <button className={clsx("rounded-l-md px-2 py-1", runTarget === "browser" ? "bg-card2 text-ink" : "text-mute")} onClick={() => setRunTarget("browser")}>Browser</button>
            <button className={clsx("rounded-r-md px-2 py-1", runTarget === "server" ? "bg-card2 text-ink" : "text-mute", !serverExec && "opacity-40")} disabled={!serverExec}
              title={serverExec ? "Run in the isolated server sandbox" : "No server sandbox on this deployment"} onClick={() => setRunTarget("server")}>Server</button>
          </div>
          <button className="btn-primary btn-sm" onClick={() => active && runPath(active)} disabled={!active || running} title="Run the open file (F5)">
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />} Run
          </button>
          <button className="btn-secondary btn-sm" onClick={() => runGuard()} disabled={!active || guardBusy} title="Ask the AI to look for bugs in this file (Ctrl+Shift+G)">
            {guardBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />} <span className="hidden lg:inline">Hive Guard</span>
          </button>
          <button className="icon-btn" onClick={saveAll} disabled={!dirty.size} aria-label="Save all" title="Save all (Ctrl+S saves the current file)"><Save className="h-4 w-4" /></button>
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
          <a className="icon-btn" href={`/api/projects/${id}/download`} aria-label="Download project" title="Download as .zip"><Download className="h-4 w-4" /></a>
          <button className="icon-btn" aria-label="Back up to Google Drive" title="Back up to Google Drive" onClick={async () => {
            if (!user.drive_connected) { router.push("/settings#drive"); return; }
            try { if (dirty.size) await saveAll(); await post(`/drive/backup/${id}`); toast("Backed up to Google Drive ✓"); }
            catch (e) { toast((e as Error).message, "bad"); }
          }}><CloudUpload className="h-4 w-4" /></button>
          <button className="icon-btn" aria-label="Keyboard shortcuts" title="Shortcuts & tips" onClick={() => setKeysOpen(true)}><Keyboard className="h-4 w-4" /></button>
          <button className="icon-btn" onClick={() => setRightOpen(!rightOpen)} aria-label="Toggle AI panel">{rightOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}</button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Left: explorer / search */}
        <aside className="flex w-56 shrink-0 flex-col border-r border-line bg-bg2/60 max-md:hidden">
          <div className="flex items-center gap-1 border-b border-line px-2 py-1.5">
            <button className={clsx("icon-btn", leftMode === "files" && "bg-card2 text-ink")} onClick={() => setLeftMode("files")} aria-label="Files"><Files className="h-4 w-4" /></button>
            <button className={clsx("icon-btn", leftMode === "search" && "bg-card2 text-ink")} onClick={() => setLeftMode("search")} aria-label="Search in project (Ctrl+Shift+F)"><Search className="h-4 w-4" /></button>
            <div className="ml-auto flex">
              <button className="icon-btn" onClick={() => createEntry("", false)} aria-label="New file" title="New file"><FilePlus2 className="h-4 w-4" /></button>
              <button className="icon-btn" onClick={() => createEntry("", true)} aria-label="New folder" title="New folder"><FolderPlus className="h-4 w-4" /></button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {leftMode === "files" ? (
              <FileTree files={files} active={active} dirty={dirty} onOpen={(p) => openFile(p)} onCreate={createEntry} onRename={renameEntry} onDelete={deleteEntry} />
            ) : (
              <div className="p-1">
                <input className="input !py-1.5 text-xs" placeholder="Search all files…" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} autoFocus aria-label="Search in project" />
                <p className="mt-1 px-1 text-[10px] text-mute">Replace inside a file: Ctrl+H in the editor.</p>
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
            )}
          </div>
        </aside>

        {/* Center: editor + bottom panel */}
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-line bg-bg2/40" role="tablist" aria-label="Open files">
            {tabs.map((t) => (
              <div key={t} role="tab" aria-selected={t === active}
                className={clsx("group flex shrink-0 cursor-pointer items-center gap-1.5 border-r border-line px-3 text-xs", t === active ? "bg-[#0e1118] text-ink" : "text-mute hover:text-ink")}
                onClick={() => openFile(t)} onAuxClick={(e) => { if (e.button === 1) closeTab(t); }}>
                <span className="font-mono">{t.split("/").pop()}</span>
                {dirty.has(t) ? (
                  <span className="h-2 w-2 rounded-full bg-warn group-hover:hidden" aria-label="unsaved" />
                ) : null}
                <button className={clsx("icon-btn !h-4 !w-4", dirty.has(t) ? "hidden group-hover:inline-flex" : "")} aria-label={`Close ${t}`} onClick={(e) => { e.stopPropagation(); closeTab(t); }}><X className="h-3 w-3" /></button>
              </div>
            ))}
          </div>
          <div className="relative min-h-0 flex-1">
            <Editor
              theme="hive-dark"
              onMount={onMount}
              loading={<div className="flex h-full items-center justify-center text-mute"><Spinner /> <span className="ml-2 text-sm">Loading editor…</span></div>}
              options={{
                fontSize: 14,
                fontFamily: "'JetBrains Mono', 'Fira Code', Menlo, Consolas, monospace",
                fontLigatures: true,
                minimap: { enabled: false },
                smoothScrolling: true,
                cursorSmoothCaretAnimation: "on",
                bracketPairColorization: { enabled: true },
                guides: { bracketPairs: true, indentation: true },
                inlineSuggest: { enabled: true },
                quickSuggestions: { other: true, comments: false, strings: true },
                suggest: { preview: true, showSnippets: true },
                lightbulb: { enabled: "on" as never },
                padding: { top: 10 },
                scrollBeyondLastLine: false,
                automaticLayout: true,
                tabSize: 4,
                renderWhitespace: "selection",
                stickyScroll: { enabled: true },
                linkedEditing: true,
                formatOnPaste: true,
              }}
            />
            {!active && editorReady && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#0e1118]">
                <div className="max-w-sm text-center text-sm text-mute">
                  <Sparkles className="mx-auto mb-3 h-7 w-7 text-accent" />
                  <p className="text-ink">Open a file from the explorer to start.</p>
                  <ul className="mt-3 space-y-1 text-left text-xs">
                    <li>• Errors are underlined as you type. Hover them, or press <kbd className="text-ink">Ctrl+.</kbd> for an AI fix.</li>
                    <li>• Grey ghost text is an AI suggestion: <kbd className="text-ink">Tab</kbd> accepts it.</li>
                    <li>• Write a comment like <code className="text-ink"># hive: add a score counter</code> and press <kbd className="text-ink">Ctrl+Enter</kbd>.</li>
                    <li>• <kbd className="text-ink">F5</kbd> runs the file, <kbd className="text-ink">Ctrl+S</kbd> saves.</li>
                  </ul>
                </div>
              </div>
            )}
          </div>
          <div className="h-1 shrink-0 cursor-row-resize bg-line/60 hover:bg-accent" onMouseDown={drag("bottom")} role="separator" aria-orientation="horizontal" aria-label="Resize bottom panel" />
          <div style={{ height: bottomH }} className="shrink-0">
            <BottomPanel
              tab={bottomTab} setTab={setBottomTab} lines={term} onClear={() => setTerm([])} onCommand={terminalCommand}
              running={running} onStop={() => { cancelRun.current?.(); setRunning(false); log("Stopped."); }}
              stdin={stdin} setStdin={setStdin} problems={problems} onJump={(p) => openFile(p.path, p.line)}
              testCommand={testCommand} setTestCommand={setTestCommand} onRunTests={runTests} testResult={testResult}
              previewDoc={previewDoc} previewKey={previewKey} onRefreshPreview={() => renderPreview(previewPath)} previewLogs={previewLogs} serverExec={serverExec}
            />
          </div>
          {/* Status bar */}
          <footer className="flex h-6 shrink-0 items-center gap-3 border-t border-line bg-bg2 px-3 text-[11px] text-mute">
            <button className={clsx("flex items-center gap-1", errors ? "text-bad" : "")} onClick={() => setBottomTab("problems")}>
              ⨯ {errors} ⚠ {warnings}
            </button>
            {activeLang && <span>{activeLang}</span>}
            {active && <span>Ln {cursor.line}, Col {cursor.col}</span>}
            <span>{dirty.size ? `${dirty.size} unsaved` : "All saved"}</span>
            {aiStatus && <span className="text-warn">{aiStatus}</span>}
            <button className="ml-auto flex items-center gap-1 hover:text-ink" onClick={async () => {
              const on = !pref("autocomplete", true);
              try { const r = await patch<{ user: User }>("/auth/profile", { preferences: { autocomplete: on } }); setUser(r.user); toast(`AI autocomplete ${on ? "on" : "off"}`, "info"); } catch { /* ignore */ }
            }} title="Toggle AI autocomplete">
              <Sparkles className="h-3 w-3" /> Autocomplete {pref("autocomplete", true) ? "on" : "off"}
            </button>
            <span className="capitalize">{user.skill_level || ""}</span>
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
                  <AgentPanel projectId={id} liveEvent={liveEvent} onFilesChanged={syncFromServer} seedRequest={agentSeed} />
                </div>
                {rightTab === "history" && <HistoryPanel projectId={id} activePath={active} refreshKey={historyKey} onReverted={syncFromServer} />}
              </div>
            </aside>
          </>
        )}
      </div>

      {/* AI quick fix review */}
      <Modal open={!!fix} onClose={() => setFix(null)} title={fix ? `Fix with Hive AI · ${fix.path}` : ""} wide>
        {fix && !fix.fixed && !fix.explanation && <div className="flex items-center gap-2 text-sm text-mute"><Spinner /> Hive is working out a fix…</div>}
        {fix?.explanation && <div className="mb-3 text-sm"><Markdown text={fix.explanation} /></div>}
        {fix?.fixed && (
          <>
            <div className="h-[50vh] overflow-hidden rounded-lg border border-line">
              <DiffEditor original={fix.original} modified={fix.fixed} language={languageFor(fix.path)} theme="hive-dark" options={{ readOnly: true, minimap: { enabled: false }, fontSize: 13, renderSideBySide: false }} />
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setFix(null)}>Discard</button>
              <button className="btn-primary" onClick={() => {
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
        <ul className="space-y-2 text-sm">
          {[
            ["Ctrl/⌘ + S", "Save (auto-save is on by default)"],
            ["F5", "Run the open file"],
            ["Tab", "Accept the grey AI suggestion"],
            ["Ctrl/⌘ + Enter", "On a comment line: write the code it describes"],
            ["Ctrl/⌘ + .", "On a problem: Fix with Hive AI / Explain"],
            ["Ctrl/⌘ + Shift + G", "Hive Guard AI bug check for this file"],
            ["Ctrl/⌘ + Shift + F", "Search the whole project"],
            ["Ctrl/⌘ + F / H", "Find / replace in this file"],
            ["F1", "Command palette (every editor action)"],
            ["Type ul>li*3 + Tab", "Emmet in HTML and CSS"],
          ].map(([k, v]) => (
            <li key={k} className="flex justify-between gap-4"><kbd className="rounded border border-line bg-bg2 px-1.5 font-mono text-xs">{k}</kbd><span className="text-right text-mute">{v}</span></li>
          ))}
        </ul>
        <button className="btn-secondary mt-4 w-full" onClick={() => { setKeysOpen(false); setRightOpen(true); setRightTab("agent"); setAgentSeed("Explain how this project works and suggest improvements"); }}>
          <Bot className="h-4 w-4" /> Ask the agent to tour this project
        </button>
      </Modal>
    </div>
  );
}
