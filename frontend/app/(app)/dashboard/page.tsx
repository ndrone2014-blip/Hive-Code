"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Code2,
  Flame,
  FolderKanban,
  FolderPlus,
  Globe,
  Megaphone,
  MessageSquare,
  Plus,
  Sparkles,
  XCircle,
} from "lucide-react";
import { get } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { bytes, LANGUAGE_LABEL, projectKind, PROJECT_KIND_LABEL, timeAgo } from "@/lib/format";
import type { Project, Template } from "@/lib/types";
import { NewProjectDialog } from "@/components/NewProjectDialog";
import { EmptyState, ErrorBox, HexIcon, Meter, StatCard } from "@/components/ui";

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

const KIND_ICON = { bot: Bot, web: Globe, code: Code2 } as const;

function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <h2 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-mute">{children}</h2>
      {action}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading dashboard">
      <div className="skeleton h-4 w-40" />
      <div className="skeleton mt-3 h-8 w-80" />
      <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-[104px]" />)}
      </div>
      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        <div className="skeleton h-72 lg:col-span-2" />
        <div className="skeleton h-72" />
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const [data, setData] = useState<Dashboard | null>(null);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [tpl, setTpl] = useState<string | undefined>();

  useEffect(() => {
    get<Dashboard>("/dashboard").then(setData).catch((e) => setError(e.message));
    get<Project[]>("/projects?sort=updated").then(setProjects).catch(() => setProjects([]));
  }, []);

  const byKind = useMemo(() => {
    const out = { bot: [] as Project[], web: [] as Project[] };
    for (const p of projects || []) {
      const k = projectKind(p);
      if (k !== "code") out[k].push(p);
    }
    return out;
  }, [projects]);
  const kindOf = useMemo(() => new Map((projects || []).map((p) => [p.id, projectKind(p)])), [projects]);

  if (error) return <ErrorBox message={error} />;
  if (!data) return <DashboardSkeleton />;
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const open = (t?: string) => { setTpl(t); setNewOpen(true); };
  const last = data.recent_projects[0];

  const quick = [
    { icon: Globe, title: "New website", text: "HTML, React + Vite or Next.js", onClick: () => open("website") },
    { icon: Bot, title: "New Discord bot", text: "discord.py, discord.js or TypeScript", onClick: () => open("discord-py") },
    { icon: Code2, title: last ? "Continue coding" : "Open workspace", text: last ? last.name : "Pick a project to work on", href: last ? `/workspace/${last.id}` : "/workspace" },
    { icon: Sparkles, title: "AI assistant", text: "Ask, explain, generate", href: "/assistant" },
  ];

  return (
    <div>
      {/* Header */}
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-7">
        <div>
          <div className="eyebrow">{today}</div>
          <h1 className="mt-2.5 text-[28px] font-semibold leading-tight tracking-tight">
            {greet}{user?.name ? `, ${user.name.split(" ")[0]}` : ""}.
          </h1>
          <p className="mt-1.5 text-[13.5px] text-mute">Here&apos;s what&apos;s happening in your hive.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/assistant" className="btn-secondary"><MessageSquare className="h-4 w-4" /> Ask AI</Link>
          <button className="btn-primary" onClick={() => open(undefined)}>
            <Plus className="h-4 w-4" /> Create project
          </button>
        </div>
      </div>

      {data.announcements.map((a) => (
        <div key={a.id} className="mb-4 flex gap-3 rounded-lg border border-accent/30 bg-accent/[0.06] p-4">
          <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          <div>
            <div className="text-[13.5px] font-semibold">{a.title}</div>
            {a.body && <div className="mt-0.5 text-[13px] text-mute">{a.body}</div>}
          </div>
        </div>
      ))}

      {!user?.onboarding && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-card p-4">
          <div className="flex items-center gap-3 text-[13.5px]">
            <HexIcon icon={Sparkles} size={30} /> Take the 2-minute skill check so Hive explains things at your level.
          </div>
          <Link href="/welcome" className="btn-secondary btn-sm">Start the check</Link>
        </div>
      )}

      {/* Quick actions */}
      <div className="stagger grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {quick.map((q) => {
          const inner = (
            <>
              <HexIcon icon={q.icon} size={38} />
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold">{q.title}</div>
                <div className="mt-0.5 truncate text-[12.5px] text-mute">{q.text}</div>
              </div>
              <ArrowUpRight className="h-4 w-4 shrink-0 text-faint transition-colors group-hover:text-accent" />
            </>
          );
          const cls = "card card-hover group flex items-center gap-3.5 p-4 text-left";
          return q.href ? (
            <Link key={q.title} href={q.href} className={cls}>{inner}</Link>
          ) : (
            <button key={q.title} className={cls} onClick={q.onClick}>{inner}</button>
          );
        })}
      </div>

      {/* Stats */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Projects" value={data.total_projects} icon={FolderKanban} hint={`${byKind.web.length} website${byKind.web.length === 1 ? "" : "s"} · ${byKind.bot.length} bot${byKind.bot.length === 1 ? "" : "s"}`} />
        <StatCard label="AI requests today" value={data.usage.today.ai_requests} hint={`of ${data.usage.limits.daily_ai_requests} per day`} icon={MessageSquare} />
        <StatCard label="Agent runs" value={data.usage.month.agent_runs} hint={`this month, of ${data.usage.limits.monthly_agent_runs}`} icon={Bot} />
        <StatCard label="Coding streak" value={`${data.streak_days} day${data.streak_days === 1 ? "" : "s"}`} hint={data.streak_days ? "Keep it going" : "Do something today to start one"} icon={Flame} />
      </div>

      <div className="mt-10 grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-10">
          {/* Recent projects */}
          <section>
            <SectionTitle action={<Link href="/projects" className="inline-flex items-center gap-1 text-[12px] text-accent2 hover:underline">All projects <ArrowRight className="h-3 w-3" /></Link>}>
              Recent projects
            </SectionTitle>
            {data.recent_projects.length === 0 ? (
              <EmptyState
                icon={FolderKanban}
                title="No projects yet"
                text="Create your first project from a template, or start from a blank page."
                action={<button className="btn-primary" onClick={() => open(undefined)}><Plus className="h-4 w-4" /> New project</button>}
              />
            ) : (
              <div className="overflow-hidden rounded-lg border border-line">
                {data.recent_projects.map((p, i) => {
                  const k = kindOf.get(p.id) || "code";
                  const KIcon = KIND_ICON[k];
                  return (
                    <Link
                      key={p.id}
                      href={`/workspace/${p.id}`}
                      className={clsx("group flex items-center gap-4 bg-card px-4 py-3.5 transition-colors hover:bg-card2", i > 0 && "border-t border-line")}
                    >
                      <span className="hex flex h-9 w-8 shrink-0 items-center justify-center bg-card2 text-mute group-hover:text-accent">
                        <KIcon className="h-4 w-4" strokeWidth={1.75} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[14px] font-medium group-hover:text-accent2">{p.name}</div>
                        <div className="mt-0.5 truncate text-[12.5px] text-mute">{p.description || "No description"}</div>
                      </div>
                      <span className="chip hidden sm:inline-flex">{PROJECT_KIND_LABEL[k]}</span>
                      <span className="chip hidden md:inline-flex">{LANGUAGE_LABEL[p.language] || p.language}</span>
                      <span className="hidden w-24 shrink-0 text-right text-[12px] tabular-nums text-faint sm:block">{timeAgo(p.updated_at)}</span>
                      <span className="hidden w-16 shrink-0 text-right text-[12px] tabular-nums text-faint lg:block">{bytes(p.size_bytes)}</span>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>

          {/* Bots and websites */}
          <div className="grid gap-6 md:grid-cols-2">
            {([
              ["bot", "Discord bots", Bot, "discord-py", "Build a bot with slash commands, then host it from the Bot panel."],
              ["web", "Websites", Globe, "website", "Start a site with live preview, then publish it with one approval."],
            ] as const).map(([k, title, Icon, t, empty]) => (
              <section key={k}>
                <SectionTitle action={<button className="text-[12px] text-accent2 hover:underline" onClick={() => open(t)}>+ New</button>}>{title}</SectionTitle>
                <div className="rounded-lg border border-line bg-card">
                  {projects === null ? (
                    <div className="space-y-2 p-4"><div className="skeleton h-4 w-2/3" /><div className="skeleton h-4 w-1/2" /></div>
                  ) : byKind[k].length === 0 ? (
                    <div className="flex items-start gap-3 p-4">
                      <HexIcon icon={Icon} size={30} tone="neutral" />
                      <p className="text-[13px] leading-relaxed text-mute">{empty}</p>
                    </div>
                  ) : (
                    <ul className="divide-y divide-line">
                      {byKind[k].slice(0, 5).map((p) => (
                        <li key={p.id}>
                          <Link href={`/workspace/${p.id}`} className="group flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-card2">
                            <Icon className="h-4 w-4 shrink-0 text-faint group-hover:text-accent" strokeWidth={1.75} />
                            <span className="min-w-0 flex-1 truncate text-[13.5px]">{p.name}</span>
                            <span className="shrink-0 text-[11.5px] text-faint">{timeAgo(p.updated_at)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            ))}
          </div>

          {/* Templates */}
          <section>
            <SectionTitle action={<Link href="/templates" className="inline-flex items-center gap-1 text-[12px] text-accent2 hover:underline">All templates <ArrowRight className="h-3 w-3" /></Link>}>
              Start from a template
            </SectionTitle>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {data.templates.filter((t) => t.id !== "blank").slice(0, 6).map((t) => (
                <button key={t.id} className="card card-hover flex flex-col justify-start p-4 text-left" onClick={() => open(t.id)}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13.5px] font-semibold">{t.title}</span>
                    <span className="chip shrink-0">{LANGUAGE_LABEL[t.language] || t.language}</span>
                  </div>
                  <div className="mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed text-mute">{t.description}</div>
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* Right rail */}
        <aside className="space-y-8">
          <section>
            <SectionTitle action={<Link href="/usage" className="text-[12px] text-accent2 hover:underline">Details</Link>}>Usage</SectionTitle>
            <div className="card space-y-4 p-4">
              <Meter label="AI requests today" value={data.usage.today.ai_requests} max={data.usage.limits.daily_ai_requests} />
              <Meter label="Autocompletes today" value={data.usage.today.completions} max={data.usage.limits.daily_completions} />
              <Meter label="Storage (MB)" value={data.usage.storage_bytes / 1024 / 1024} max={data.usage.limits.storage_mb} />
            </div>
          </section>

          <section>
            <SectionTitle>Activity</SectionTitle>
            <div className="card p-4">
              {data.activity.length === 0 ? (
                <p className="text-[13px] text-mute">Your activity will show up here.</p>
              ) : (
                <ol className="relative space-y-4 before:absolute before:bottom-2 before:left-[7px] before:top-2 before:w-px before:bg-line">
                  {data.activity.map((a) => {
                    const Icon = ACT_ICON[a.kind] || Activity;
                    const tone = a.kind.endsWith("failed") ? "text-bad" : a.kind.endsWith("passed") || a.kind.endsWith("completed") ? "text-ok" : "text-mute";
                    return (
                      <li key={a.id} className="relative flex gap-3 text-[13px]">
                        <span className="relative z-10 flex h-4 w-4 shrink-0 items-center justify-center bg-card">
                          <Icon className={clsx("h-3.5 w-3.5", tone)} />
                        </span>
                        <div className="-mt-0.5 min-w-0">
                          <div className="leading-snug">{a.message}</div>
                          <div className="mt-0.5 text-[11.5px] text-faint">{timeAgo(a.created_at)}</div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </section>

          <section>
            <SectionTitle action={<Link href="/assistant" className="text-[12px] text-accent2 hover:underline">Open</Link>}>Conversations</SectionTitle>
            <div className="card">
              {data.recent_conversations.length === 0 ? (
                <p className="p-4 text-[13px] text-mute">No conversations yet.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {data.recent_conversations.map((c) => (
                    <li key={c.id}>
                      <Link href={`/assistant?c=${c.id}`} className="flex items-center justify-between gap-2 px-4 py-2.5 text-[13px] transition-colors hover:bg-card2">
                        <span className="truncate">{c.title}</span>
                        <span className="shrink-0 text-[11.5px] text-faint">{timeAgo(c.updated_at)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </aside>
      </div>
      <NewProjectDialog open={newOpen} onClose={() => setNewOpen(false)} initialTemplate={tpl} />
    </div>
  );
}
