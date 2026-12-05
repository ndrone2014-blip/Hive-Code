"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import {
  ArrowLeft, ArrowRight, ExternalLink, Laptop, Loader2, Maximize, Monitor, Play, RefreshCw, RotateCw, Server, Smartphone, Square, Tablet, Zap,
} from "lucide-react";
import { get, post } from "@/lib/api";
import type { ProjectRole, RuntimeStatus } from "@/lib/types";
import { useDialogs } from "@/components/ui";
import { StatusBadge } from "./panels/common";

const DEVICES = {
  desktop: { label: "Desktop", w: 0, h: 0, icon: Monitor },
  laptop: { label: "Laptop", w: 1366, h: 768, icon: Laptop },
  tablet: { label: "Tablet", w: 768, h: 1024, icon: Tablet },
  mobile: { label: "Mobile", w: 390, h: 844, icon: Smartphone },
  custom: { label: "Custom", w: 1024, h: 700, icon: Maximize },
} as const;
type DeviceKey = keyof typeof DEVICES;

export function PreviewPane({ projectId, role, previewDoc, previewKey, onRefreshInstant, instantLogs, hasHtml }: {
  projectId: string;
  role: ProjectRole;
  previewDoc: string | null;
  previewKey: number;
  onRefreshInstant: () => void;
  instantLogs: { level: string; text: string }[];
  hasHtml: boolean;
}) {
  const { toast } = useDialogs();
  const [mode, setMode] = useState<"instant" | "server">("instant");
  const [device, setDevice] = useState<DeviceKey>("desktop");
  const [custom, setCustom] = useState({ w: 1024, h: 700 });
  const [rotated, setRotated] = useState(false);
  const [rt, setRt] = useState<RuntimeStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<string[]>(["/"]);
  const [hIdx, setHIdx] = useState(0);
  const [address, setAddress] = useState("/");
  const [frameKey, setFrameKey] = useState(0);
  const [loadingFrame, setLoadingFrame] = useState(false);
  const [serverLogs, setServerLogs] = useState("");
  const [box, setBox] = useState({ w: 800, h: 400 });
  const areaRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const job = rt?.job;
  const live = job && job.status !== "stopped";
  const canRun = role !== "viewer";

  useEffect(() => {
    get<RuntimeStatus>(`/projects/${projectId}/runtime/preview`).then((s) => {
      setRt(s);
      if (s.job && s.job.status !== "stopped") setMode("server");
      else if (!hasHtml && s.detected) setMode("server");
    }).catch(() => undefined);
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll while a dev server is running (status + server output).
  useEffect(() => {
    if (mode !== "server" || !live) return;
    const t = setInterval(async () => {
      try {
        const [s, l] = await Promise.all([get<RuntimeStatus>(`/projects/${projectId}/runtime/preview`), get<{ logs: string }>(`/projects/${projectId}/runtime/preview/logs?tail=200`)]);
        setRt(s);
        setServerLogs(l.logs);
      } catch { /* transient */ }
    }, 3000);
    return () => clearInterval(t);
  }, [mode, live, projectId]);

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  async function server(action: "start" | "stop" | "restart") {
    setBusy(true);
    try {
      const r = await post<{ job: RuntimeStatus["job"] }>(`/projects/${projectId}/runtime/preview/${action}`);
      setRt((s) => (s ? { ...s, job: r.job } : s));
      setFrameKey((k) => k + 1);
    } catch (e) { toast((e as Error).message, "bad"); }
    finally { setBusy(false); }
  }

  const navigate = (path: string) => {
    const p = path.startsWith("/") ? path : "/" + path;
    const next = [...history.slice(0, hIdx + 1), p];
    setHistory(next);
    setHIdx(next.length - 1);
    setAddress(p);
    setFrameKey((k) => k + 1);
  };
  const move = (d: -1 | 1) => {
    const i = Math.max(0, Math.min(history.length - 1, hIdx + d));
    setHIdx(i);
    setAddress(history[i]);
    setFrameKey((k) => k + 1);
  };

  const dev = DEVICES[device];
  let w = device === "custom" ? custom.w : dev.w;
  let h = device === "custom" ? custom.h : dev.h;
  if (rotated && w) [w, h] = [h, w];
  const scale = w ? Math.min(1, (box.w - 16) / w, (box.h - 16) / h) : 1;
  const serverUrl = job?.url && job.status !== "stopped" ? job.url.replace(/\/$/, "") + history[hIdx] : null;
  const ready = job?.status === "online";

  const frame = mode === "instant"
    ? (previewDoc ? <iframe key={previewKey} title="Website preview" className="h-full w-full bg-white" sandbox="allow-scripts allow-modals allow-forms" srcDoc={previewDoc} /> : null)
    : serverUrl && ready
      ? <iframe key={frameKey} title="Dev server preview" className="h-full w-full bg-white" src={serverUrl} onLoad={() => setLoadingFrame(false)} sandbox="allow-scripts allow-forms allow-modals allow-popups" />
      : null;

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col bg-bg2">
      <div className="flex flex-wrap items-center gap-1 border-b border-line px-1.5 py-1">
        <div className="flex rounded-md border border-line text-[11px]" role="group" aria-label="Preview mode">
          <button className={clsx("flex items-center gap-1 rounded-l-md px-2 py-0.5", mode === "instant" ? "bg-card2 text-ink" : "text-mute")} onClick={() => setMode("instant")} title="Instant preview: renders your HTML/CSS/JS files in the browser as you type"><Zap className="h-3 w-3" /> Instant</button>
          <button className={clsx("flex items-center gap-1 rounded-r-md px-2 py-0.5", mode === "server" ? "bg-card2 text-ink" : "text-mute")} onClick={() => setMode("server")} title="Run the project's real dev server (Next.js, Vite, Flask…) in an isolated container"><Server className="h-3 w-3" /> Dev server</button>
        </div>
        {mode === "server" && (
          <>
            <button className="icon-btn" disabled={hIdx === 0} onClick={() => move(-1)} aria-label="Back"><ArrowLeft className="h-3.5 w-3.5" /></button>
            <button className="icon-btn" disabled={hIdx >= history.length - 1} onClick={() => move(1)} aria-label="Forward"><ArrowRight className="h-3.5 w-3.5" /></button>
          </>
        )}
        <button className="icon-btn" aria-label="Reload preview" title="Reload" onClick={() => { if (mode === "instant") onRefreshInstant(); else { setLoadingFrame(true); setFrameKey((k) => k + 1); } }}>
          {loadingFrame ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
        </button>
        {mode === "server" && (
          <form className="min-w-[120px] flex-1" onSubmit={(e) => { e.preventDefault(); navigate(address); }}>
            <input className="input !py-0.5 font-mono text-[11px]" value={address} onChange={(e) => setAddress(e.target.value)} aria-label="Address" disabled={!ready} />
          </form>
        )}
        {mode === "instant" && <div className="flex-1" />}
        <div className="flex items-center" role="group" aria-label="Device">
          {(Object.keys(DEVICES) as DeviceKey[]).map((k) => {
            const I = DEVICES[k].icon;
            return <button key={k} className={clsx("icon-btn", device === k && "bg-card2 text-ink")} title={DEVICES[k].label} aria-label={DEVICES[k].label} aria-pressed={device === k} onClick={() => setDevice(k)}><I className="h-3.5 w-3.5" /></button>;
          })}
          {device !== "desktop" && <button className="icon-btn" title="Rotate" aria-label="Rotate" onClick={() => setRotated(!rotated)}><RotateCw className="h-3.5 w-3.5" /></button>}
        </div>
        {device === "custom" && (
          <span className="flex items-center gap-0.5 text-[11px]">
            <input className="input !w-14 !px-1 !py-0.5 text-[11px]" type="number" min={240} max={3840} value={custom.w} onChange={(e) => setCustom({ ...custom, w: Number(e.target.value) || 320 })} aria-label="Width" />×
            <input className="input !w-14 !px-1 !py-0.5 text-[11px]" type="number" min={240} max={3840} value={custom.h} onChange={(e) => setCustom({ ...custom, h: Number(e.target.value) || 320 })} aria-label="Height" />
          </span>
        )}
        {mode === "server" && serverUrl && ready && <a className="icon-btn" href={serverUrl} target="_blank" rel="noreferrer" aria-label="Open in new tab" title="Open in a new tab"><ExternalLink className="h-3.5 w-3.5" /></a>}
        <button className="icon-btn" aria-label="Full screen" title="Full screen" onClick={() => rootRef.current?.requestFullscreen?.()}><Maximize className="h-3.5 w-3.5" /></button>
      </div>

      {mode === "server" && (
        <div className="flex items-center gap-2 border-b border-line px-2 py-1 text-[11px]">
          <StatusBadge status={job?.status || "never"} />
          {rt?.detected && <span className="text-mute">{rt.detected.framework}</span>}
          {job?.hint && <span className="truncate text-warn">{job.hint}</span>}
          {rt && !rt.available && <span className="text-mute">Dev servers need the sandbox runner (not set up on this server). Instant preview still works for HTML/CSS/JS.</span>}
          {rt?.detect_error && !live && <span className="truncate text-warn">{rt.detect_error}</span>}
          {canRun && rt?.available && (
            <span className="ml-auto flex gap-1">
              {!live ? (
                <button className="btn-primary btn-sm !py-0.5" disabled={busy || !rt.detected} onClick={() => server("start")}><Play className="h-3 w-3" /> Start dev server</button>
              ) : (
                <>
                  <button className="btn-secondary btn-sm !py-0.5" disabled={busy} onClick={() => server("restart")}><RotateCw className="h-3 w-3" /> Restart</button>
                  <button className="btn-danger btn-sm !py-0.5" disabled={busy} onClick={() => server("stop")}><Square className="h-3 w-3" /> Stop</button>
                </>
              )}
            </span>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <div ref={areaRef} className={clsx("relative min-w-0 flex-1 overflow-hidden", w ? "bg-[#0a0c10]" : "")}>
          {frame ? (
            w ? (
              <div className="absolute left-1/2 top-2 origin-top overflow-hidden rounded-lg border border-line shadow-2xl" style={{ width: w, height: h, transform: `translateX(-50%) scale(${scale})` }}>
                {frame}
              </div>
            ) : frame
          ) : (
            <div className="flex h-full items-center justify-center p-4 text-center text-sm text-mute">
              {mode === "instant"
                ? "Open an HTML file (like index.html) to preview it here. It updates as you type."
                : live ? <span className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Starting the dev server (installing packages can take a minute)…</span>
                  : "Start the dev server to preview frameworks like Next.js, React/Vite, Flask or FastAPI."}
            </div>
          )}
          {w > 0 && frame && <div className="absolute bottom-1 right-2 text-[10px] text-mute">{w}×{h} · {Math.round(scale * 100)}%</div>}
        </div>
        <div className="hidden w-60 shrink-0 overflow-y-auto border-l border-line p-2 font-mono text-[11px] lg:block">
          <div className="mb-1 font-sans text-[11px] text-mute">{mode === "instant" ? "Page console" : "Server output"}</div>
          {mode === "instant" ? (
            <>
              {instantLogs.length === 0 && <div className="text-mute">No console output.</div>}
              {instantLogs.map((l, i) => <div key={i} className={clsx("whitespace-pre-wrap break-words", l.level === "error" && "text-bad", l.level === "warn" && "text-warn")}>{l.text}</div>)}
            </>
          ) : <pre className="whitespace-pre-wrap break-words">{serverLogs || "—"}</pre>}
        </div>
      </div>
    </div>
  );
}
