"use client";

import { useCallback, useEffect, useState } from "react";
import clsx from "clsx";
import { Megaphone, Search, ShieldAlert, Trash2 } from "lucide-react";
import { del, get, patch, post, put } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { bytes, timeAgo } from "@/lib/format";
import { PageHeader } from "@/components/AppShell";
import { EmptyState, ErrorBox, PageLoader, StatCard, useDialogs } from "@/components/ui";

type Stats = { users: number; new_users_24h: number; suspended: number; projects: number; conversations: number; agent_runs_30d: number; ai_requests_24h: number; storage_bytes: number; by_provider: { provider: string; requests: number; tokens: number }[] };
type AdminUser = { id: string; email: string; name: string; role: string; suspended: boolean; email_verified: boolean; skill_level: string | null; created_at: string; last_login_at: string | null };
type Prov = { name: string; enabled: boolean; configured: boolean; default_model: string; fast_model: string; health: { ok: boolean; message?: string; models?: string[] } };
type Audit = { id: string; category: string; action: string; target: string | null; detail: Record<string, unknown>; ip: string | null; created_at: string };

const TABS = ["Overview", "Users", "AI providers", "Limits", "Security & errors", "Announcements"] as const;

export default function AdminPage() {
  const { user } = useAuth();
  const { toast, confirm, prompt } = useDialogs();
  const [tab, setTab] = useState<(typeof TABS)[number]>("Overview");
  const [stats, setStats] = useState<Stats | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [q, setQ] = useState("");
  const [provs, setProvs] = useState<Prov[] | null>(null);
  const [limits, setLimits] = useState<Record<string, number> | null>(null);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [auditCat, setAuditCat] = useState("security");
  const [anns, setAnns] = useState<{ id: string; title: string; body: string; active: boolean }[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadUsers = useCallback(() => get<AdminUser[]>(`/admin/users?q=${encodeURIComponent(q)}`).then(setUsers).catch((e) => setError(e.message)), [q]);

  useEffect(() => {
    if (user?.role !== "admin") return;
    setError(null);
    if (tab === "Overview") get<Stats>("/admin/stats").then(setStats).catch((e) => setError(e.message));
    if (tab === "Users") loadUsers();
    if (tab === "AI providers") get<Prov[]>("/admin/providers").then(setProvs).catch((e) => setError(e.message));
    if (tab === "Limits") get<{ limits: Record<string, number> }>("/admin/limits").then((r) => setLimits(r.limits)).catch((e) => setError(e.message));
    if (tab === "Security & errors") get<Audit[]>(`/admin/audit?category=${auditCat}`).then(setAudit).catch((e) => setError(e.message));
    if (tab === "Announcements") get<typeof anns>("/admin/announcements").then(setAnns).catch((e) => setError(e.message));
  }, [tab, user, loadUsers, auditCat]);

  if (user?.role !== "admin") return <EmptyState icon={ShieldAlert} title="Administrators only" text="You don't have access to this page." />;

  async function act(fn: () => Promise<unknown>, msg: string, after?: () => void) {
    try { await fn(); toast(msg); after?.(); } catch (e) { toast((e as Error).message, "bad"); }
  }

  return (
    <div>
      <PageHeader title="Administration" subtitle="Platform health, users, providers and limits. Every action here is audited." />
      <div className="mb-6 flex flex-wrap gap-1 border-b border-line">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={clsx("-mb-px border-b-2 px-3 py-2 text-sm", tab === t ? "border-accent text-ink" : "border-transparent text-mute hover:text-ink")}>{t}</button>
        ))}
      </div>
      <ErrorBox message={error} className="mb-4" />

      {tab === "Overview" && (stats ? (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Users" value={stats.users} hint={`+${stats.new_users_24h} in 24h · ${stats.suspended} suspended`} />
            <StatCard label="Projects" value={stats.projects} hint={bytes(stats.storage_bytes)} />
            <StatCard label="AI requests (24h)" value={stats.ai_requests_24h} />
            <StatCard label="Agent runs (30d)" value={stats.agent_runs_30d} hint={`${stats.conversations} conversations`} />
          </div>
          <div className="card p-4">
            <h2 className="mb-3 font-medium">Usage by provider (30 days)</h2>
            {stats.by_provider.length === 0 ? <p className="text-sm text-mute">No AI usage yet.</p> : (
              <table className="w-full text-sm"><tbody>
                {stats.by_provider.map((p) => <tr key={p.provider} className="border-b border-line last:border-0"><td className="py-2">{p.provider}</td><td className="text-right tabular-nums">{p.requests} requests</td><td className="text-right tabular-nums text-mute">{p.tokens.toLocaleString()} tokens</td></tr>)}
              </tbody></table>
            )}
          </div>
        </div>
      ) : <PageLoader />)}

      {tab === "Users" && (
        <div>
          <form className="relative mb-4 max-w-sm" onSubmit={(e) => { e.preventDefault(); loadUsers(); }}>
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-mute" />
            <input className="input pl-9" placeholder="Search by email or name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" />
          </form>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-bg2 text-left text-xs text-mute"><tr><th className="px-3 py-2">User</th><th className="px-3 py-2">Role</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Joined</th><th /></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-b border-line last:border-0">
                    <td className="px-3 py-2.5"><div>{u.name}</div><div className="text-xs text-mute">{u.email}{!u.email_verified && " · unverified"}</div></td>
                    <td className="px-3 py-2.5 capitalize">{u.role}</td>
                    <td className="px-3 py-2.5">{u.suspended ? <span className="text-bad">Suspended</span> : <span className="text-ok">Active</span>}</td>
                    <td className="px-3 py-2.5 text-mute">{timeAgo(u.created_at)}</td>
                    <td className="px-3 py-2.5 text-right">
                      {u.id !== user.id && (
                        <div className="flex justify-end gap-1">
                          {u.suspended ? (
                            <button className="btn-secondary btn-sm" onClick={() => act(() => post(`/admin/users/${u.id}/restore`), "Account restored", loadUsers)}>Restore</button>
                          ) : (
                            <button className="btn-danger btn-sm" onClick={async () => {
                              const reason = await prompt({ title: `Suspend ${u.email}?`, label: "Reason (for the audit log)", confirmLabel: "Suspend" });
                              if (reason !== null) act(() => post(`/admin/users/${u.id}/suspend`, { reason }), "Account suspended", loadUsers);
                            }}>Suspend</button>
                          )}
                          <button className="btn-ghost btn-sm" onClick={async () => {
                            const role = u.role === "admin" ? "user" : "admin";
                            if (await confirm({ title: role === "admin" ? "Make administrator?" : "Remove administrator?", message: `${u.email} will ${role === "admin" ? "get full admin access" : "lose admin access"}.`, danger: role === "admin" }))
                              act(() => post(`/admin/users/${u.id}/role`, { role }), "Role updated", loadUsers);
                          }}>{u.role === "admin" ? "Make user" : "Make admin"}</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "AI providers" && (provs ? (
        <div className="grid gap-3 md:grid-cols-2">
          {provs.map((p) => (
            <div key={p.name} className="card p-4">
              <div className="flex items-center justify-between">
                <div className="font-medium capitalize">{p.name}</div>
                <label className="flex items-center gap-2 text-xs text-mute">Enabled
                  <input type="checkbox" className="accent-accent" checked={p.enabled} onChange={(e) => act(() => patch(`/admin/providers/${p.name}`, { enabled: e.target.checked }), "Saved", () => setProvs(provs.map((x) => x.name === p.name ? { ...x, enabled: e.target.checked } : x)))} />
                </label>
              </div>
              <div className={clsx("mt-2 text-xs", p.health.ok ? "text-ok" : "text-mute")}>
                {p.configured ? (p.health.ok ? `Healthy · ${p.health.models?.length ?? 0} models listed` : `Unhealthy: ${p.health.message}`) : "No platform key in the server environment (users can still add their own)."}
              </div>
              <form className="mt-3 grid grid-cols-2 gap-2" onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                act(() => patch(`/admin/providers/${p.name}`, { default_model: f.get("default_model"), fast_model: f.get("fast_model") }), "Models saved");
              }}>
                <div><label className="label">Main model</label><input name="default_model" className="input font-mono text-xs" defaultValue={p.default_model} list={`models-${p.name}`} /></div>
                <div><label className="label">Fast model (autocomplete)</label><input name="fast_model" className="input font-mono text-xs" defaultValue={p.fast_model} list={`models-${p.name}`} /></div>
                <datalist id={`models-${p.name}`}>{p.health.models?.map((m) => <option key={m} value={m} />)}</datalist>
                <button className="btn-secondary btn-sm col-span-2 justify-self-end">Save models</button>
              </form>
            </div>
          ))}
        </div>
      ) : <PageLoader />)}

      {tab === "Limits" && (limits ? (
        <form className="card grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(e) => {
          e.preventDefault();
          act(() => put<{ limits: Record<string, number> }>("/admin/limits", limits).then((r) => setLimits(r.limits)), "Limits saved");
        }}>
          {Object.entries(limits).map(([k, v]) => (
            <div key={k}>
              <label className="label capitalize" htmlFor={k}>{k.replaceAll("_", " ")}</label>
              <input id={k} type="number" min={0} className="input" value={v} onChange={(e) => setLimits({ ...limits, [k]: Number(e.target.value) })} />
            </div>
          ))}
          <div className="sm:col-span-2 lg:col-span-3"><button className="btn-primary">Save limits</button></div>
        </form>
      ) : <PageLoader />)}

      {tab === "Security & errors" && (
        <div>
          <div className="mb-3 flex gap-1">
            {["security", "auth", "admin", "error"].map((c) => (
              <button key={c} className={auditCat === c ? "btn-primary btn-sm capitalize" : "btn-secondary btn-sm capitalize"} onClick={() => setAuditCat(c)}>{c === "error" ? "Platform errors" : c}</button>
            ))}
          </div>
          {audit.length === 0 ? <p className="text-sm text-mute">Nothing logged here yet.</p> : (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-xs">
                <tbody>
                  {audit.map((a) => (
                    <tr key={a.id} className="border-b border-line align-top last:border-0">
                      <td className="whitespace-nowrap px-3 py-2 text-mute">{timeAgo(a.created_at)}</td>
                      <td className="px-3 py-2 font-medium">{a.action}</td>
                      <td className="px-3 py-2">{a.target}</td>
                      <td className="px-3 py-2 font-mono text-mute">{Object.keys(a.detail || {}).length ? JSON.stringify(a.detail) : ""}</td>
                      <td className="px-3 py-2 text-mute">{a.ip}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "Announcements" && (
        <div className="space-y-4">
          <form className="card space-y-3 p-4" onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const form = e.currentTarget;
            act(() => post("/admin/announcements", { title: f.get("title"), body: f.get("body"), active: true }), "Announcement published", () => {
              form.reset();
              get<typeof anns>("/admin/announcements").then(setAnns);
            });
          }}>
            <div><label className="label" htmlFor="at">Title</label><input id="at" name="title" className="input" required maxLength={200} /></div>
            <div><label className="label" htmlFor="ab">Message</label><textarea id="ab" name="body" className="input min-h-20" maxLength={4000} /></div>
            <button className="btn-primary"><Megaphone className="h-4 w-4" /> Publish to all dashboards</button>
          </form>
          {anns.map((a) => (
            <div key={a.id} className="card flex items-start justify-between gap-3 p-4">
              <div><div className="font-medium">{a.title} {!a.active && <span className="chip ml-1">hidden</span>}</div><div className="text-sm text-mute">{a.body}</div></div>
              <div className="flex gap-1">
                <button className="btn-ghost btn-sm" onClick={() => act(() => patch(`/admin/announcements/${a.id}`, { ...a, active: !a.active }), "Updated", () => setAnns(anns.map((x) => x.id === a.id ? { ...x, active: !x.active } : x)))}>{a.active ? "Hide" : "Show"}</button>
                <button className="icon-btn" aria-label="Delete" onClick={() => act(() => del(`/admin/announcements/${a.id}`), "Deleted", () => setAnns(anns.filter((x) => x.id !== a.id)))}><Trash2 className="h-4 w-4" /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
