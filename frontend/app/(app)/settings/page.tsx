"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AtSign, BellRing, CheckCircle2, Cloud, ExternalLink, Laptop, RotateCcw, ShieldCheck, Trash2 } from "lucide-react";
import { del, get, patch, post, put } from "@/lib/api";
import QRCode from "qrcode";
import { useAuth } from "@/lib/auth";
import { bytes, timeAgo } from "@/lib/format";
import type { User } from "@/lib/types";
import { PageHeader } from "@/components/AppShell";
import { ErrorBox, NoticeBox, Spinner, useDialogs } from "@/components/ui";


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

      <Username />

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
  return (
    <Section id="providers" title="AI providers" desc="Keys, priority order, preferred models and tests now live on their own page.">
      <Link className="btn-secondary" href="/ai-providers">Open AI Providers</Link>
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

function Username() {
  const { user, setUser } = useAuth();
  const { toast } = useDialogs();
  const [value, setValue] = useState(user?.username || "");
  const [check, setCheck] = useState<{ available: boolean; message: string } | null>(null);
  useEffect(() => {
    const v = value.trim().toLowerCase();
    if (!v || v === user?.username) { setCheck(null); return; }
    const t = setTimeout(() => { get<{ available: boolean; message: string }>(`/auth/username-available?u=${encodeURIComponent(v)}`).then(setCheck).catch(() => undefined); }, 350);
    return () => clearTimeout(t);
  }, [value, user?.username]);
  return (
    <Section title="Username" desc="Your public handle on Hive Code, shown on shared projects and teams.">
      <form className="flex flex-wrap items-start gap-3" onSubmit={async (e) => {
        e.preventDefault();
        try { const r = await put<{ user: User }>("/auth/username", { username: value }); setUser(r.user); toast("Username saved"); }
        catch (err) { toast((err as Error).message, "bad"); }
      }}>
        <div className="min-w-60 flex-1">
          <div className="relative">
            <AtSign className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
            <input className="input !pl-8 font-mono" value={value} onChange={(e) => setValue(e.target.value)} maxLength={30} placeholder="your-handle" aria-label="Username" />
          </div>
          {check && <p className={`mt-1.5 text-xs ${check.available ? "text-ok" : "text-[#f08a82]"}`}>{check.message}</p>}
        </div>
        <button className="btn-primary" disabled={!value.trim() || (check !== null && !check.available)}>Save</button>
      </form>
    </Section>
  );
}

function TwoFactor() {
  const { user, refresh } = useAuth();
  const { toast } = useDialogs();
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ secret: string; otpauth_uri: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!user) return null;

  async function start() {
    setError(null);
    try {
      const r = await post<{ secret: string; otpauth_uri: string }>("/auth/2fa/setup", { password });
      // The QR code is drawn here in the browser; the secret is never sent to another service.
      setSetup({ ...r, qr: await QRCode.toDataURL(r.otpauth_uri, { margin: 1, width: 180, color: { dark: "#111111", light: "#F7F6F2" } }) });
    } catch (e) { setError((e as Error).message); }
  }
  async function enable() {
    setError(null);
    try {
      const r = await post<{ recovery_codes: string[] }>("/auth/2fa/enable", { code });
      setCodes(r.recovery_codes); setSetup(null); setCode(""); setPassword(""); refresh(); toast("Two-factor sign-in is on");
    } catch (e) { setError((e as Error).message); }
  }
  async function disable() {
    setError(null);
    try { await post("/auth/2fa/disable", { code, password }); setCode(""); setPassword(""); setCodes(null); refresh(); toast("Two-factor sign-in is off"); }
    catch (e) { setError((e as Error).message); }
  }

  return (
    <Section id="two-factor" title="Two-factor sign-in" desc="After your password (or Google), also ask for a code from an authenticator app such as Google Authenticator, Microsoft Authenticator or 1Password.">
      {codes && (
        <NoticeBox tone="warn" className="mb-4">
          <b>Save these recovery codes now.</b> Each one signs you in once if you lose your phone. They won&apos;t be shown again.
          <div className="mt-2 grid grid-cols-2 gap-1 font-mono text-[13px] sm:grid-cols-5">{codes.map((c) => <span key={c}>{c}</span>)}</div>
        </NoticeBox>
      )}
      {user.totp_enabled ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-sm text-ok"><ShieldCheck className="h-4 w-4" /> On. You&apos;ll be asked for a code each time you sign in.</div>
          <div className="flex flex-wrap items-end gap-3">
            {user.has_password && <input type="password" className="input max-w-56" placeholder="Current password" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Current password" />}
            <input className="input max-w-44 font-mono" placeholder="Code or recovery code" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Authentication code" />
            <button className="btn-danger" onClick={disable} disabled={code.length < 6}>Turn off</button>
          </div>
        </div>
      ) : setup ? (
        <div className="flex flex-wrap gap-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.qr} alt="QR code to add Hive Code to your authenticator app" className="h-[180px] w-[180px] rounded-md" />
          <div className="min-w-64 flex-1 space-y-3 text-sm">
            <p className="text-mute">1. Scan the code with your authenticator app, or type this key: <code className="font-mono text-ink break-all">{setup.secret}</code></p>
            <p className="text-mute">2. Enter the 6-digit code it shows:</p>
            <div className="flex gap-2">
              <input className="input max-w-40 text-center font-mono tracking-[0.25em]" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} aria-label="Code from your app" />
              <button className="btn-primary" onClick={enable} disabled={code.length !== 6}>Turn on</button>
              <button className="btn-ghost" onClick={() => { setSetup(null); setCode(""); }}>Cancel</button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          {user.has_password && <input type="password" className="input max-w-64" placeholder="Current password" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Current password" />}
          <button className="btn-primary" onClick={start}><ShieldCheck className="h-4 w-4" /> Set up two-factor sign-in</button>
        </div>
      )}
      <ErrorBox message={error} className="mt-3" />
    </Section>
  );
}

function Notifications() {
  const { toast } = useDialogs();
  const [groups, setGroups] = useState<{ id: string; label: string; enabled: boolean }[]>([]);
  const [note, setNote] = useState("");
  useEffect(() => { get<{ groups: typeof groups; always_on: string }>("/notifications/preferences").then((r) => { setGroups(r.groups); setNote(r.always_on); }).catch(() => undefined); }, []);
  async function toggle(id: string, enabled: boolean) {
    try {
      const r = await put<{ groups: typeof groups }>("/notifications/preferences", { [id]: enabled });
      setGroups(r.groups);
    } catch (e) { toast((e as Error).message, "bad"); }
  }
  return (
    <Section id="notifications" title="Notifications" desc="Choose what shows up in your notification bell.">
      <ul className="grid gap-2 sm:grid-cols-2">
        {groups.map((g) => (
          <li key={g.id}>
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-line bg-bg2 px-3 py-2.5 text-sm">
              <span className="flex items-center gap-2"><BellRing className="h-3.5 w-3.5 text-mute" />{g.label}</span>
              <input type="checkbox" className="h-4 w-4 accent-[var(--color-accent)]" checked={g.enabled} onChange={(e) => toggle(g.id, e.target.checked)} />
            </label>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-faint">{note}</p>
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
      <PageHeader title="Settings" subtitle="Your profile, username, editor, notifications, Google Drive, two-factor sign-in and security." />
      <div className="space-y-5">
        <Suspense>
          <Profile />
          <Providers />
          <Drive />
          <GitHub />
          <Notifications />
          <TwoFactor />
          <Security />
        </Suspense>
      </div>
    </div>
  );
}
