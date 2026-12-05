"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Cloud, ExternalLink, KeyRound, Laptop, RotateCcw, Trash2 } from "lucide-react";
import { del, get, patch, post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { bytes, timeAgo } from "@/lib/format";
import type { ProviderInfo, User } from "@/lib/types";
import { PageHeader } from "@/components/AppShell";
import { ErrorBox, NoticeBox, Spinner, useDialogs } from "@/components/ui";

const KEY_LINKS: Record<string, { url: string; hint: string }> = {
  gemini: { url: "https://aistudio.google.com/apikey", hint: "Free key from Google AI Studio" },
  groq: { url: "https://console.groq.com/keys", hint: "Free key from the Groq console" },
  openrouter: { url: "https://openrouter.ai/keys", hint: "Free models available with a free account" },
  ollama: { url: "https://ollama.com/download", hint: "Your own Ollama server URL (must be reachable from the Hive server)" },
};

function Section({ id, title, children, desc }: { id?: string; title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="card scroll-mt-6 p-5">
      <h2 className="font-medium">{title}</h2>
      {desc && <p className="mt-0.5 text-sm text-mute">{desc}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Profile() {
  const { user, setUser } = useAuth();
  const { toast } = useDialogs();
  const [name, setName] = useState(user?.name || "");
  const prefs = (user?.preferences || {}) as Record<string, unknown>;
  async function save(body: Record<string, unknown>, msg = "Saved") {
    try {
      const r = await patch<{ user: User }>("/auth/profile", body);
      setUser(r.user);
      toast(msg);
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  }
  if (!user) return null;
  return (
    <>
      <Section title="Profile">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); save({ name }); }}>
          <div className="min-w-60 flex-1">
            <label className="label" htmlFor="name">Display name</label>
            <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </div>
          <div className="min-w-60 flex-1">
            <span className="label">Email</span>
            <div className="input flex items-center gap-2 opacity-80">
              {user.email} {user.email_verified && <CheckCircle2 className="h-3.5 w-3.5 text-ok" aria-label="verified" />}
            </div>
          </div>
          <button className="btn-primary">Save</button>
        </form>
      </Section>

      <Section title="Skill level" desc="Hive explains things at this level everywhere (chat, tools, quick fixes, Hive Guard).">
        <div className="flex flex-wrap items-center gap-2">
          {(["beginner", "intermediate", "advanced"] as const).map((l) => (
            <button key={l} aria-pressed={user.skill_level === l} className={user.skill_level === l ? "btn-primary capitalize" : "btn-secondary capitalize"} onClick={() => save({ skill_level: l }, `Skill level set to ${l}`)}>
              {l}
            </button>
          ))}
          <Link href="/welcome" className="btn-ghost"><RotateCcw className="h-4 w-4" /> Retake the skill check</Link>
        </div>
      </Section>

      <Section title="Editor" desc="Saved to your account, so they follow you to any device.">
        <div className="grid gap-4 sm:grid-cols-2">
          {[
            ["autocomplete", "AI ghost-text autocomplete (Tab to accept)", true],
            ["guardOnSave", "Run Hive Guard AI check when saving", false],
            ["autoSave", "Auto-save after you stop typing", true],
            ["minimap", "Show minimap", false],
          ].map(([key, label, def]) => {
            const on = prefs[key as string] === undefined ? (def as boolean) : Boolean(prefs[key as string]);
            return (
              <label key={key as string} className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-line bg-bg2 px-3 py-2.5 text-sm">
                {label as string}
                <input type="checkbox" className="h-4 w-4 accent-accent" checked={on} onChange={(e) => save({ preferences: { [key as string]: e.target.checked } })} />
              </label>
            );
          })}
          <label className="flex items-center justify-between gap-3 rounded-lg border border-line bg-bg2 px-3 py-2.5 text-sm">
            Font size
            <select className="input !w-24 !py-1" value={String(prefs.fontSize || 14)} onChange={(e) => save({ preferences: { fontSize: Number(e.target.value) } })}>
              {[12, 13, 14, 15, 16, 18, 20].map((n) => <option key={n}>{n}</option>)}
            </select>
          </label>
          <label className="flex items-center justify-between gap-3 rounded-lg border border-line bg-bg2 px-3 py-2.5 text-sm">
            Tab size
            <select className="input !w-24 !py-1" value={String(prefs.tabSize || 4)} onChange={(e) => save({ preferences: { tabSize: Number(e.target.value) } })}>
              {[2, 4, 8].map((n) => <option key={n}>{n}</option>)}
            </select>
          </label>
        </div>
      </Section>
    </>
  );
}

function Providers() {
  const { toast } = useDialogs();
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [creds, setCreds] = useState<{ provider: string; hint: string; base_url: string | null }[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    get<{ providers: ProviderInfo[] }>("/ai/providers").then((r) => setProviders(r.providers)).catch(() => undefined);
    get<typeof creds>("/ai/credentials").then(setCreds).catch(() => undefined);
  }, []);
  useEffect(() => load(), [load]);

  async function save(name: string) {
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ health: { ok: boolean; message?: string } }>("/ai/credentials", { provider: name, api_key: key, base_url: name === "ollama" ? url : null });
      setEditing(null);
      setKey("");
      load();
      toast(r.health.ok ? "Key saved and working ✓" : `Key saved, but the check failed: ${r.health.message || "unknown error"}`, r.health.ok ? "ok" : "bad");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section id="providers" title="AI providers" desc="Automatic mode uses the first available provider and falls back to the next. Your own keys are encrypted and never shown again.">
      <div className="space-y-2">
        {providers.map((p) => {
          const cred = creds.find((c) => c.provider === p.name);
          return (
            <div key={p.name} className="rounded-lg border border-line bg-bg2 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-sm font-medium">
                    {p.label}
                    {p.configured ? (
                      <span className="chip !text-ok">{p.source === "user" ? "your key" : "provided by site"}</span>
                    ) : (
                      <span className="chip">not set up</span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-mute">
                    Model: {p.model} · {cred ? `Key ${cred.hint || cred.base_url}` : KEY_LINKS[p.name].hint}
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <a className="btn-ghost btn-sm" href={KEY_LINKS[p.name].url} target="_blank" rel="noopener noreferrer">
                    Get key <ExternalLink className="h-3 w-3" />
                  </a>
                  <button className="btn-secondary btn-sm" onClick={() => { setEditing(editing === p.name ? null : p.name); setError(null); }}>
                    <KeyRound className="h-3.5 w-3.5" /> {cred ? "Replace" : "Add key"}
                  </button>
                  {cred && (
                    <button className="btn-ghost btn-sm" aria-label={`Remove ${p.label} key`} onClick={async () => { await del(`/ai/credentials/${p.name}`); load(); toast("Key removed"); }}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              {editing === p.name && (
                <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); save(p.name); }}>
                  {p.name === "ollama" && (
                    <input className="input min-w-60 flex-1" placeholder="https://your-ollama-host/v1" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Ollama URL" />
                  )}
                  <input
                    className="input min-w-60 flex-1 font-mono"
                    type="password"
                    autoComplete="off"
                    placeholder={p.name === "ollama" ? "API key (optional)" : "Paste your API key"}
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    aria-label={`${p.label} API key`}
                  />
                  <button className="btn-primary" disabled={busy}>{busy && <Spinner />} Save & test</button>
                </form>
              )}
            </div>
          );
        })}
      </div>
      <ErrorBox message={error} className="mt-3" />
    </Section>
  );
}

function Drive() {
  const { user, refresh } = useAuth();
  const { toast, prompt } = useDialogs();
  const params = useSearchParams();
  const [status, setStatus] = useState<{ available: boolean; connected: boolean } | null>(null);
  const [backups, setBackups] = useState<{ id: string; name: string; size?: string; modifiedTime: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const flag = params.get("drive");
  useEffect(() => {
    get<{ available: boolean; connected: boolean }>("/drive/status").then(setStatus).catch(() => undefined);
  }, [user?.drive_connected]);
  useEffect(() => {
    if (flag === "connected") { toast("Google Drive connected"); refresh(); }
  }, [flag, toast, refresh]);
  if (!status) return null;
  return (
    <Section id="drive" title="Google Drive backups" desc="Save copies of your projects to a “Hive Code Backups” folder in your own Google Drive. Hive Code can only see files it created.">
      {flag?.startsWith("error") && (
        <ErrorBox className="mb-3" message={flag === "error_other_account" ? "That Google account is linked to a different Hive Code user." : "Drive permission wasn't granted. Please try again and tick the Google Drive box."} />
      )}
      {!status.available ? (
        <NoticeBox>Google sign-in isn&apos;t configured on this server yet, so Drive backups are unavailable.</NoticeBox>
      ) : !status.connected ? (
        <a className="btn-primary" href="/api/integrations/drive/connect"><Cloud className="h-4 w-4" /> Connect Google Drive</a>
      ) : (
        <div>
          <div className="flex flex-wrap gap-2">
            <span className="chip !text-ok"><CheckCircle2 className="h-3 w-3" /> Connected</span>
            <button className="btn-secondary btn-sm" onClick={() => get<typeof backups>("/drive/backups").then(setBackups).catch((e) => setError(e.message))}>Show my backups</button>
            <button className="btn-ghost btn-sm" onClick={async () => { await post("/drive/disconnect"); setStatus({ ...status, connected: false }); refresh(); toast("Disconnected"); }}>Disconnect</button>
          </div>
          <p className="mt-2 text-xs text-mute">Back up any project from its workspace (☁ button) or the projects list.</p>
          <ErrorBox message={error} className="mt-3" />
          {backups && (
            <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
              {backups.length === 0 && <li className="p-3 text-sm text-mute">No backups yet.</li>}
              {backups.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-2 p-3 text-sm">
                  <div className="min-w-0">
                    <div className="truncate">{b.name}</div>
                    <div className="text-[11px] text-mute">{timeAgo(b.modifiedTime)}{b.size ? ` · ${bytes(Number(b.size))}` : ""}</div>
                  </div>
                  <button className="btn-secondary btn-sm" onClick={async () => {
                    const name = await prompt({ title: "Restore backup", label: "New project name", initial: b.name.replace(/ \[.*\]\.zip$/, "") });
                    if (!name) return;
                    try { const r = await post<{ project_id: string; files: number }>("/drive/restore", { file_id: b.id, name }); toast(`Restored ${r.files} files`); location.href = `/workspace/${r.project_id}`; }
                    catch (e) { toast((e as Error).message, "bad"); }
                  }}>Restore</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Section>
  );
}

function GitHub() {
  const { toast, confirm } = useDialogs();
  const params = useSearchParams();
  const flag = params.get("github");
  const [st, setSt] = useState<{ configured: boolean; connected: boolean; login: string | null; scopes: string } | null>(null);
  const load = useCallback(() => { get<typeof st>("/integrations/github/status").then(setSt).catch(() => undefined); }, []);
  useEffect(load, [load]);
  useEffect(() => { if (flag === "connected") toast("GitHub connected"); }, [flag, toast]);
  if (!st) return null;
  return (
    <Section id="github" title="GitHub" desc="Import private repositories and push or pull from the Git panel. Your GitHub token is encrypted on the server and never sent to your browser, the AI, or logs.">
      {flag && flag !== "connected" && (
        <ErrorBox className="mb-3" message={flag === "other_account" ? "That GitHub account is linked to a different Hive Code user." : flag === "denied" ? "GitHub access wasn't granted." : "Connecting GitHub didn't finish. Please try again."} />
      )}
      {!st.configured ? (
        <NoticeBox>The GitHub integration isn&apos;t set up on this server yet (the admin needs to add a GitHub OAuth app; see the setup guide). Public repositories can still be imported by URL.</NoticeBox>
      ) : st.connected ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="chip !text-ok"><CheckCircle2 className="h-3 w-3" /> Connected{st.login ? ` as @${st.login}` : ""}</span>
          {st.scopes && <span className="chip">scopes: {st.scopes}</span>}
          <a className="btn-secondary btn-sm" href="/api/integrations/github/connect">Reconnect</a>
          <button className="btn-ghost btn-sm" onClick={async () => {
            if (!(await confirm({ title: "Disconnect GitHub?", message: "Hive deletes its copy of your token. Push and pull to private repositories stop working until you reconnect.", confirmLabel: "Disconnect", danger: true }))) return;
            await del("/integrations/github"); load(); toast("GitHub disconnected");
          }}>Disconnect</button>
        </div>
      ) : (
        <a className="btn-primary" href="/api/integrations/github/connect"><ExternalLink className="h-4 w-4" /> Connect GitHub</a>
      )}
    </Section>
  );
}

function Security() {
  const { user, logout } = useAuth();
  const { toast, confirm } = useDialogs();
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [sessions, setSessions] = useState<{ id: string; user_agent: string; ip: string; last_seen_at: string; current: boolean }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = () => get<typeof sessions>("/auth/sessions").then(setSessions).catch(() => undefined);
  useEffect(() => { load(); }, []);
  if (!user) return null;
  return (
    <>
      <Section title={user.has_password ? "Change password" : "Set a password"} desc={user.has_password ? undefined : "You sign in with Google. Add a password to also sign in with email."}>
        <form className="flex flex-wrap items-end gap-3" onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          try { await post("/auth/change-password", { current_password: cur, new_password: next }); setCur(""); setNext(""); toast("Password updated. Other devices were signed out."); load(); }
          catch (err) { setError((err as Error).message); }
        }}>
          {user.has_password && (
            <div className="min-w-56 flex-1"><label className="label" htmlFor="cur">Current password</label><input id="cur" type="password" className="input" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></div>
          )}
          <div className="min-w-56 flex-1"><label className="label" htmlFor="new">New password</label><input id="new" type="password" className="input" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></div>
          <button className="btn-primary">Update</button>
        </form>
        <ErrorBox message={error} className="mt-3" />
      </Section>
      <Section title="Active sessions" desc="Devices signed in to your account.">
        <ul className="divide-y divide-line rounded-lg border border-line">
          {sessions.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 p-3 text-sm">
              <div className="flex min-w-0 items-center gap-3">
                <Laptop className="h-4 w-4 shrink-0 text-mute" />
                <div className="min-w-0">
                  <div className="truncate">{s.user_agent.slice(0, 80) || "Unknown device"}</div>
                  <div className="text-[11px] text-mute">{s.ip} · active {timeAgo(s.last_seen_at)} {s.current && "· this device"}</div>
                </div>
              </div>
              {!s.current && <button className="btn-ghost btn-sm" onClick={async () => { await del(`/auth/sessions/${s.id}`); load(); }}>Sign out</button>}
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Delete account" desc="Permanently deletes your account, projects, conversations and keys.">
        <button className="btn-danger" onClick={async () => {
          if (!(await confirm({ title: "Delete your account?", message: "Everything will be permanently deleted. This cannot be undone.", confirmLabel: "Delete my account", danger: true }))) return;
          await del("/auth/account");
          await logout();
        }}><Trash2 className="h-4 w-4" /> Delete account</button>
      </Section>
    </>
  );
}

export default function SettingsPage() {
  return (
    <div>
      <PageHeader title="Settings" subtitle="Your profile, AI providers, editor, Google Drive and security." />
      <div className="space-y-5">
        <Suspense>
          <Profile />
          <Providers />
          <Drive />
          <GitHub />
          <Security />
        </Suspense>
      </div>
    </div>
  );
}
