"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Bot,
  CheckCircle2,
  Flame,
  FolderKanban,
  FolderPlus,
  Megaphone,
  MessageSquare,
  Plus,
  Sparkles,
  XCircle,
} from "lucide-react";
import { get } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { bytes, LANGUAGE_LABEL, timeAgo } from "@/lib/format";
import type { Template } from "@/lib/types";
import { PageHeader } from "@/components/AppShell";
import { NewProjectDialog } from "@/components/NewProjectDialog";
import { EmptyState, ErrorBox, Meter, PageLoader, StatCard } from "@/components/ui";

type Dashboard = {
  total_projects: number;
  recent_projects: { id: string; name: string; language: string; description: string; updated_at: string; size_bytes: number }[];
  recent_conversations: { id: string; title: string; updated_at: string }[];
  activity: { id: string; kind: string; message: string; created_at: string; project_id: string | null }[];
  usage: {
    limits: Record<string, number>;
    today: { ai_requests: number; completions: number };
    month: { ai_requests: number; agent_runs: number; tokens_in: number; tokens_out: number };
    storage_bytes: number;
  };
  announcements: { id: string; title: string; body: string }[];
  streak_days: number;
  templates: Template[];
};

const ACT_ICON: Record<string, React.ElementType> = {
  project_created: FolderPlus,
  agent_started: Bot,
  agent_completed: CheckCircle2,
  agent_failed: XCircle,
  tests_passed: CheckCircle2,
  tests_failed: XCircle,
};

export default function DashboardPage() {
  const { user } = useAuth();
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [tpl, setTpl] = useState<string | undefined>();

  useEffect(() => {
    get<Dashboard>("/dashboard").then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <ErrorBox message={error} />;
  if (!data) return <PageLoader />;
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <div>
      <PageHeader
        title={`${greet}${user?.name ? `, ${user.name.split(" ")[0]}` : ""} 👋`}
        subtitle="Here's what's happening in your hive."
        actions={
          <button className="btn-primary" onClick={() => { setTpl(undefined); setNewOpen(true); }}>
            <Plus className="h-4 w-4" /> Create new project
          </button>
        }
      />

      {data.announcements.map((a) => (
        <div key={a.id} className="card mb-4 flex gap-3 border-accent/30 p-4">
          <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          <div>
            <div className="text-sm font-medium">{a.title}</div>
            {a.body && <div className="mt-0.5 text-sm text-mute">{a.body}</div>}
          </div>
        </div>
      ))}

      {!user?.onboarding && (
        <div className="card mb-6 flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex items-center gap-3 text-sm">
            <Sparkles className="h-4 w-4 text-accent" /> Take the 2-minute skill check so Hive explains things at your level.
          </div>
          <Link href="/welcome" className="btn-secondary btn-sm">Start</Link>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total projects" value={data.total_projects} icon={FolderKanban} />
        <StatCard label="AI requests today" value={data.usage.today.ai_requests} hint={`of ${data.usage.limits.daily_ai_requests} per day`} icon={MessageSquare} />
        <StatCard label="Agent runs this month" value={data.usage.month.agent_runs} hint={`of ${data.usage.limits.monthly_agent_runs}`} icon={Bot} />
        <StatCard label="Coding streak" value={`${data.streak_days} day${data.streak_days === 1 ? "" : "s"}`} hint={data.streak_days ? "Keep it going!" : "Do something today to start one"} icon={Flame} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <section className="lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-medium">Recent projects</h2>
            <Link href="/projects" className="text-xs text-accent2 hover:underline">View all</Link>
          </div>
          {data.recent_projects.length === 0 ? (
            <EmptyState
              icon={FolderKanban}
              title="No projects yet"
              text="Create your first project from a template, or start blank."
              action={<button className="btn-primary" onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" /> New project</button>}
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {data.recent_projects.map((p) => (
                <Link key={p.id} href={`/workspace/${p.id}`} className="card group p-4 transition-colors hover:border-accent/40">
                  <div className="flex items-center justify-between">
                    <span className="truncate font-medium group-hover:text-accent">{p.name}</span>
                    <span className="chip">{LANGUAGE_LABEL[p.language] || p.language}</span>
                  </div>
                  <p className="mt-1 line-clamp-1 text-xs text-mute">{p.description || "No description"}</p>
                  <p className="mt-3 text-[11px] text-mute">Updated {timeAgo(p.updated_at)} · {bytes(p.size_bytes)}</p>
                </Link>
              ))}
            </div>
          )}

          <h2 className="mb-3 mt-7 font-medium">Quick-start templates</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            {data.templates.filter((t) => t.id !== "blank").slice(0, 6).map((t) => (
              <button key={t.id} className="card p-3 text-left transition-colors hover:border-accent/40" onClick={() => { setTpl(t.id); setNewOpen(true); }}>
                <div className="text-sm font-medium">{t.title}</div>
                <div className="mt-0.5 line-clamp-2 text-xs text-mute">{t.description}</div>
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-6">
          <div className="card p-4">
            <h2 className="mb-3 font-medium">Usage overview</h2>
            <div className="space-y-3">
              <Meter label="AI requests today" value={data.usage.today.ai_requests} max={data.usage.limits.daily_ai_requests} />
              <Meter label="Autocompletes today" value={data.usage.today.completions} max={data.usage.limits.daily_completions} />
              <Meter label="Storage (MB)" value={data.usage.storage_bytes / 1024 / 1024} max={data.usage.limits.storage_mb} />
            </div>
            <Link href="/usage" className="mt-3 inline-block text-xs text-accent2 hover:underline">Details</Link>
          </div>

          <div className="card p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-medium">Recent conversations</h2>
              <Link href="/assistant" className="text-xs text-accent2 hover:underline">Open assistant</Link>
            </div>
            {data.recent_conversations.length === 0 ? (
              <p className="text-sm text-mute">No conversations yet.</p>
            ) : (
              <ul className="space-y-2">
                {data.recent_conversations.map((c) => (
                  <li key={c.id}>
                    <Link href={`/assistant?c=${c.id}`} className="flex items-center justify-between gap-2 text-sm hover:text-accent">
                      <span className="truncate">{c.title}</span>
                      <span className="shrink-0 text-[11px] text-mute">{timeAgo(c.updated_at)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card p-4">
            <h2 className="mb-3 flex items-center gap-2 font-medium"><Activity className="h-4 w-4 text-mute" /> Recent activity</h2>
            {data.activity.length === 0 ? (
              <p className="text-sm text-mute">Your activity will show up here.</p>
            ) : (
              <ul className="space-y-2.5">
                {data.activity.map((a) => {
                  const Icon = ACT_ICON[a.kind] || Activity;
                  return (
                    <li key={a.id} className="flex gap-2.5 text-sm">
                      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${a.kind.endsWith("failed") ? "text-bad" : a.kind.endsWith("passed") || a.kind.endsWith("completed") ? "text-ok" : "text-mute"}`} />
                      <div className="min-w-0">
                        <div className="truncate">{a.message}</div>
                        <div className="text-[11px] text-mute">{timeAgo(a.created_at)}</div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>
      <NewProjectDialog open={newOpen} onClose={() => setNewOpen(false)} initialTemplate={tpl} />
    </div>
  );
}
