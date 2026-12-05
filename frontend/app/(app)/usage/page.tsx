"use client";

import { useEffect, useState } from "react";
import { get } from "@/lib/api";
import { PageHeader } from "@/components/AppShell";
import { ErrorBox, Meter, PageLoader, StatCard } from "@/components/ui";

type Usage = {
  limits: Record<string, number>;
  today: { ai_requests: number; completions: number; exec_seconds: number };
  month: { ai_requests: number; agent_runs: number; tokens_in: number; tokens_out: number };
  storage_bytes: number;
  daily: { date: string; ai_request: number; completion: number; agent_run: number }[];
};

export default function UsagePage() {
  const [u, setU] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    get<Usage>("/usage").then(setU).catch((e) => setError(e.message));
  }, []);
  if (error) return <ErrorBox message={error} />;
  if (!u) return <PageLoader />;
  const max = Math.max(1, ...u.daily.map((d) => d.ai_request + d.agent_run));
  const h = hover !== null ? u.daily[hover] : null;
  return (
    <div>
      <PageHeader title="Usage" subtitle="Your AI and compute usage against this site's limits. Limits reset daily (UTC) and monthly." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="AI requests this month" value={u.month.ai_requests.toLocaleString()} hint={`limit ${u.limits.monthly_ai_requests.toLocaleString()}`} />
        <StatCard label="Agent runs this month" value={u.month.agent_runs} hint={`limit ${u.limits.monthly_agent_runs}`} />
        <StatCard label="Tokens this month" value={(u.month.tokens_in + u.month.tokens_out).toLocaleString()} hint={`${u.month.tokens_in.toLocaleString()} in · ${u.month.tokens_out.toLocaleString()} out (where reported)`} />
        <StatCard label="Code run time today" value={`${u.today.exec_seconds}s`} hint={`limit ${u.limits.daily_exec_seconds}s`} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section className="card p-5">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="font-medium">AI requests, last 30 days</h2>
            <span className="text-xs text-mute tabular-nums">{h ? `${h.date}: ${h.ai_request} requests, ${h.agent_run} agent runs` : "Hover a bar"}</span>
          </div>
          <div className="flex h-40 items-end gap-[3px]" role="img" aria-label="Daily AI requests for the last 30 days">
            {u.daily.map((d, i) => (
              <div
                key={d.date}
                className="flex h-full flex-1 flex-col justify-end"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
              >
                <div
                  className={`w-full rounded-t-[3px] ${hover === i ? "bg-accent2" : "bg-accent"}`}
                  style={{ height: `${((d.ai_request + d.agent_run) / max) * 100}%`, minHeight: d.ai_request + d.agent_run ? 2 : 0 }}
                />
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-[10px] text-mute">
            <span>{u.daily[0]?.date}</span>
            <span>today</span>
          </div>
        </section>
        <section className="card space-y-4 p-5">
          <h2 className="font-medium">Limits</h2>
          <Meter label="AI requests today" value={u.today.ai_requests} max={u.limits.daily_ai_requests} />
          <Meter label="Autocompletes today" value={u.today.completions} max={u.limits.daily_completions} />
          <Meter label="Agent runs this month" value={u.month.agent_runs} max={u.limits.monthly_agent_runs} />
          <Meter label="Storage used (MB)" value={u.storage_bytes / 1024 / 1024} max={u.limits.storage_mb} />
          <p className="text-xs text-mute">
            Max project size {u.limits.max_project_mb} MB · max file {u.limits.max_file_kb} KB · max {u.limits.max_projects} projects · answers up to{" "}
            {u.limits.max_response_tokens.toLocaleString()} tokens. Adding your own API key on the AI Providers page uses your provider&apos;s limits for AI calls (Hive&apos;s fair-use counters still apply).
          </p>
        </section>
      </div>
    </div>
  );
}
