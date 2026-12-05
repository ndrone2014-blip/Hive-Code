"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { Bot, Cpu, Play, RotateCw, Send, Square, Terminal } from "lucide-react";
import { get, post } from "@/lib/api";
import type { Job, ProjectRole, RuntimeStatus } from "@/lib/types";
import { useDialogs } from "@/components/ui";
import { Markdown } from "@/components/Markdown";
import { EnvEditor } from "./EnvPanel";
import { Empty, Err, PanelHeader, Section, StatusBadge, timeAgo, useLoad } from "./common";

type AssistReply = {
  intent: string; reply: string; needs_confirm?: boolean; confirm_label?: string; needs_env?: string[];
  explanation?: string | null; logs?: string; job: Job | null;
};

function uptime(s: number | null) {
  if (s === null || s === undefined) return "";
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

export function BotPanel({ projectId, role }: { projectId: string; role: ProjectRole }) {
  const { toast } = useDialogs();
  const st = useLoad(() => get<RuntimeStatus>(`/projects/${projectId}/runtime/bot`), [projectId]);
  const [logs, setLogs] = useState("");
  const [stats, setStats] = useState<{ available: boolean; cpu?: string; memory?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [chat, setChat] = useState<{ who: "you" | "hive"; text: string; reply?: AssistReply; pending?: string }[]>([]);
  const [msg, setMsg] = useState("");
  const consoleRef = useRef<HTMLPreElement>(null);
  const canRun = role !== "viewer";
  const job = st.data?.job;
  const live = job && job.status !== "stopped";

  // Poll status + console while the bot is running.
  useEffect(() => {
    if (!live || !canRun) return;
    const t = setInterval(async () => {
      try {
        const [s, l] = await Promise.all([
          get<RuntimeStatus>(`/projects/${projectId}/runtime/bot`),
          get<{ logs: string }>(`/projects/${projectId}/runtime/bot/logs?tail=400`),
        ]);
        st.setData(s);
        setLogs(l.logs);
      } catch { /* transient */ }
    }, 2500);
    return () => clearInterval(t);
  }, [live, canRun, projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!live || job?.status !== "online") { setStats(null); return; }
    get<{ available: boolean; cpu?: string; memory?: string }>(`/projects/${projectId}/runtime/bot/stats`).then(setStats).catch(() => setStats(null));
  }, [live, job?.status, projectId]);

  useEffect(() => { consoleRef.current?.scrollTo({ top: consoleRef.current.scrollHeight }); }, [logs]);

  async function action(a: "start" | "stop" | "restart") {
    setBusy(true);
    try {
      const r = await post<{ job: Job }>(`/projects/${projectId}/runtime/bot/${a}`);
      st.setData((d) => (d ? { ...d, job: r.job } : d));
      if (a === "stop") setLogs("");
      await st.reload();
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  }

  async function ask(text: string, confirm = false) {
    if (!confirm) setChat((c) => [...c, { who: "you", text }]);
    setBusy(true);
    try {
      const r = await post<AssistReply>(`/projects/${projectId}/bot-assistant`, { message: text, confirm });
      setChat((c) => [...c.map((m) => (m.pending ? { ...m, pending: undefined } : m)), { who: "hive", text: r.reply, reply: r, pending: r.needs_confirm ? text : undefined }]);
      if (r.logs) setLogs(r.logs);
      if (r.job) st.setData((d) => (d ? { ...d, job: r.job } : d));
      st.reload();
    } catch (e) {
      setChat((c) => [...c, { who: "hive", text: `⚠️ ${(e as Error).message}` }]);
    } finally {
      setBusy(false);
    }
  }

  const d = st.data;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Discord bot" onRefresh={st.reload} loading={st.loading} />
      <Err message={st.error} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section title="Status">
          <div className="flex items-center gap-2">
            <StatusBadge status={job?.status || "never"} />
            {job?.status === "online" && <span className="text-[11px] text-mute">up {uptime(job.uptime_s)}</span>}
            {job && job.restarts > 0 && <span className="text-[11px] text-warn">{job.restarts} auto-restart(s)</span>}
          </div>
          {job?.status === "starting" && <p className="mt-1 text-[11px] text-mute">The process is running. Waiting for Discord to confirm the login before showing Online.</p>}
          {job?.hint && <p className="mt-1.5 rounded border border-bad/40 bg-bad/10 px-2 py-1 text-[11.5px] text-bad">{job.hint}</p>}
          {stats?.available && <p className="mt-1 flex items-center gap-1 text-[11px] text-mute"><Cpu className="h-3 w-3" /> CPU {stats.cpu} · RAM {stats.memory}</p>}
          {d?.detected ? (
            <p className="mt-1.5 text-[11px] text-mute">Detected <span className="text-ink">{d.detected.framework}</span> in <span className="font-mono text-ink">{d.detected.entry}</span></p>
          ) : d?.detect_error ? <p className="mt-1.5 text-[11px] text-warn">{d.detect_error}</p> : null}
          {d && !d.available && (
            <p className="mt-1.5 rounded border border-line bg-bg px-2 py-1 text-[11px] text-mute">
              Bot hosting needs the execution runner, which isn&apos;t set up on this server yet. You can still build and edit your bot here and run it on your own computer. See the hosting guide in Docs.
            </p>
          )}
          {canRun && (
            <div className="mt-2 flex gap-1">
              {!live ? (
                <button className="btn-primary btn-sm flex-1" disabled={busy || !d?.available || !d?.detected || (d?.missing_env.length || 0) > 0} onClick={() => action("start")}>
                  <Play className="h-3.5 w-3.5" /> Start
                </button>
              ) : (
                <>
                  <button className="btn-secondary btn-sm flex-1" disabled={busy} onClick={() => action("restart")}><RotateCw className="h-3.5 w-3.5" /> Restart</button>
                  <button className="btn-danger btn-sm flex-1" disabled={busy} onClick={() => action("stop")}><Square className="h-3.5 w-3.5" /> Stop</button>
                </>
              )}
            </div>
          )}
          {job && <p className="mt-1 text-[10.5px] text-mute">Last start {timeAgo(job.started_at)}{job.exit_code !== null ? ` · exit code ${job.exit_code}` : ""}</p>}
        </Section>

        <Section title="Console" right={<Terminal className="h-3 w-3 text-mute" />}>
          <pre ref={consoleRef} className="max-h-56 min-h-[80px] overflow-auto whitespace-pre-wrap rounded border border-line bg-bg p-2 font-mono text-[11px] leading-4" aria-live="polite">
            {logs || (live ? "Waiting for output…" : "Start the bot to see its live console here. Secret values are masked.")}
          </pre>
        </Section>

        {canRun && (
          <Section title="Bot assistant">
            <div className="space-y-1.5">
              {chat.length === 0 && <p className="text-[11px] text-mute">Try “Start my bot”, “Why is it offline?”, “Show the console” or “Restart”. Actions always ask you first.</p>}
              {chat.map((m, i) => (
                <div key={i} className={clsx("rounded-md px-2 py-1.5 text-xs", m.who === "you" ? "ml-6 bg-accent/15" : "mr-2 border border-line bg-bg")}>
                  {m.who === "hive" ? <Markdown text={m.text} /> : m.text}
                  {m.reply?.explanation && <div className="mt-1 border-t border-line pt-1"><Markdown text={m.reply.explanation} /></div>}
                  {m.pending && m.reply?.needs_confirm && (
                    <button className="btn-primary btn-sm mt-1.5" disabled={busy} onClick={() => ask(m.pending!, true)}>{m.reply.confirm_label}</button>
                  )}
                </div>
              ))}
            </div>
            <form className="mt-1.5 flex gap-1" onSubmit={(e) => { e.preventDefault(); if (msg.trim()) { ask(msg.trim()); setMsg(""); } }}>
              <input className="input !py-1 text-xs" placeholder="Start my bot" value={msg} onChange={(e) => setMsg(e.target.value)} aria-label="Ask the bot assistant" />
              <button className="icon-btn" disabled={busy || !msg.trim()} aria-label="Send"><Send className="h-3.5 w-3.5" /></button>
            </form>
          </Section>
        )}

        <Section title="Token & environment">
          <EnvEditor projectId={projectId} role={role} highlight={["DISCORD_TOKEN"]} onChanged={st.reload} />
        </Section>
        {!d?.detected && !st.loading && (
          <Empty>
            <Bot className="mb-1 h-4 w-4" />
            New to bots? Create a project from the <b>Discord bot</b> templates (Python, JavaScript or TypeScript). They print a ready line Hive Code uses to confirm the bot is really online.
          </Empty>
        )}
      </div>
    </div>
  );
}
