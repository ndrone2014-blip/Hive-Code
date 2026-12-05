"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, Copy, Mail, Pencil, Plus, Trash2, UserMinus, Users } from "lucide-react";
import { del, get, patch, post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { timeAgo } from "@/lib/format";
import { PageHeader } from "@/components/AppShell";
import { EmptyState, ErrorBox, NoticeBox, PageLoader, Spinner, useDialogs } from "@/components/ui";

type Member = { user_id: string; name: string; email: string; role: "owner" | "admin" | "member"; avatar_url?: string | null };
type Invite = { id: string; email: string; role: string; expires_at: string; expired: boolean };
type Team = { id: string; name: string; my_role: "owner" | "admin" | "member"; created_at: string; members: Member[]; invites: Invite[] };
type Data = { teams: Team[]; pending_invites: { id: string; team: string; role: string }[] };

function TeamsInner() {
  const { user } = useAuth();
  const params = useSearchParams();
  const router = useRouter();
  const { toast, confirm, prompt } = useDialogs();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ team: string; email: string; link: string; emailed: boolean } | null>(null);
  const token = params.get("invite");

  const load = useCallback(() => { get<Data>("/teams").then(setData).catch((e) => setError(e.message)); }, []);
  useEffect(load, [load]);

  async function accept(body: { token?: string; invite_id?: string }) {
    try {
      const r = await post<{ name: string }>("/teams/invites/accept", body);
      toast(`You joined ${r.name}`);
      if (body.token) router.replace("/teams");
      load();
    } catch (e) { setError((e as Error).message); }
  }

  async function run(fn: () => Promise<unknown>, ok?: string) {
    try { await fn(); if (ok) toast(ok); load(); } catch (e) { toast((e as Error).message, "bad"); }
  }

  if (!data && !error) return <PageLoader />;
  return (
    <div>
      <PageHeader title="Teams" subtitle="Group people, then share projects with the whole team as viewers or editors."
        actions={<button className="btn-primary" onClick={async () => {
          const name = await prompt({ title: "New team", label: "Team name", placeholder: "Drone Hive Studios" });
          if (name) run(() => post("/teams", { name }), "Team created");
        }}><Plus className="h-4 w-4" /> New team</button>} />
      <ErrorBox message={error} className="mb-4" />
      {token && (
        <NoticeBox className="mb-4">
          You were invited to a team.{" "}
          <button className="btn-primary btn-sm ml-2" onClick={() => accept({ token })}><Check className="h-3.5 w-3.5" /> Accept invite</button>
          <span className="ml-2 text-xs text-mute">The invite must be for {user?.email}.</span>
        </NoticeBox>
      )}
      {!!data?.pending_invites.length && (
        <div className="mb-6 space-y-2">
          {data.pending_invites.map((i) => (
            <div key={i.id} className="card flex items-center gap-3 p-3 text-sm">
              <Mail className="h-4 w-4 text-accent" />
              <span className="flex-1">You&apos;re invited to <b>{i.team}</b> as {i.role}.</span>
              <button className="btn-primary btn-sm" onClick={() => accept({ invite_id: i.id })}>Accept</button>
            </div>
          ))}
        </div>
      )}
      {link && (
        <div className="card mb-6 p-4 text-sm">
          <p>{link.emailed ? `We emailed ${link.email} an invite to ${link.team}.` : `Email isn't set up on this server, so send ${link.email} this invite link yourself:`}</p>
          <div className="mt-2 flex gap-2">
            <input className="input font-mono text-xs" readOnly value={link.link} onFocus={(e) => e.target.select()} aria-label="Invite link" />
            <button className="btn-secondary" onClick={() => { navigator.clipboard.writeText(link.link); toast("Link copied"); }}><Copy className="h-4 w-4" /> Copy</button>
          </div>
          <p className="mt-1 text-xs text-mute">The link works once, only for that email address, and expires in 7 days.</p>
        </div>
      )}
      {data && data.teams.length === 0 ? (
        <EmptyState icon={Users} title="No teams yet" text="Create a team, invite people by email, then share projects with it from My Projects → Share." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {data?.teams.map((t) => {
            const admin = t.my_role === "owner" || t.my_role === "admin";
            return (
              <section key={t.id} className="card p-4">
                <div className="mb-3 flex items-center gap-2">
                  <Users className="h-4 w-4 text-accent" />
                  <h2 className="flex-1 truncate font-medium">{t.name}</h2>
                  <span className="chip capitalize">{t.my_role}</span>
                  {admin && <button className="icon-btn" aria-label={`Rename ${t.name}`} onClick={async () => {
                    const name = await prompt({ title: "Rename team", label: "Name", initial: t.name });
                    if (name) run(() => patch(`/teams/${t.id}`, { name }), "Team renamed");
                  }}><Pencil className="h-4 w-4" /></button>}
                  {t.my_role === "owner" && <button className="icon-btn" aria-label={`Delete ${t.name}`} onClick={async () => {
                    if (await confirm({ title: "Delete team?", message: `${t.name} is deleted and its project shares stop working.`, confirmLabel: "Delete", danger: true }))
                      run(() => del(`/teams/${t.id}`), "Team deleted");
                  }}><Trash2 className="h-4 w-4" /></button>}
                </div>
                <ul className="divide-y divide-line rounded-lg border border-line text-sm">
                  {t.members.map((m) => (
                    <li key={m.user_id} className="flex items-center gap-2 px-3 py-2">
                      <span className="min-w-0 flex-1 truncate">{m.name} <span className="text-xs text-mute">{m.email}</span></span>
                      {t.my_role === "owner" && m.role !== "owner" ? (
                        <select className="rounded border border-line bg-bg px-1 py-0.5 text-xs" value={m.role} aria-label={`Role for ${m.name}`}
                          onChange={(e) => run(() => patch(`/teams/${t.id}/members/${m.user_id}`, { role: e.target.value }), "Role updated")}>
                          <option value="member">Member</option>
                          <option value="admin">Admin</option>
                        </select>
                      ) : <span className="chip capitalize">{m.role}</span>}
                      {m.role !== "owner" && (admin || m.user_id === user?.id) && (
                        <button className="icon-btn" aria-label={m.user_id === user?.id ? "Leave team" : `Remove ${m.name}`} title={m.user_id === user?.id ? "Leave team" : "Remove"}
                          onClick={async () => {
                            const leaving = m.user_id === user?.id;
                            if (await confirm({ title: leaving ? "Leave this team?" : `Remove ${m.name}?`, message: "Projects shared with the team stop being available to them.", confirmLabel: leaving ? "Leave" : "Remove", danger: true }))
                              run(() => del(`/teams/${t.id}/members/${m.user_id}`), leaving ? "You left the team" : "Member removed");
                          }}><UserMinus className="h-4 w-4" /></button>
                      )}
                    </li>
                  ))}
                </ul>
                {admin && (
                  <>
                    {t.invites.length > 0 && (
                      <ul className="mt-3 space-y-1 text-xs">
                        {t.invites.map((i) => (
                          <li key={i.id} className="flex items-center gap-2 text-mute">
                            <Mail className="h-3.5 w-3.5" /> <span className="flex-1 truncate">{i.email} · {i.role} · {i.expired ? "expired" : `expires ${timeAgo(i.expires_at).replace(" ago", "")}`}</span>
                            <button className="text-bad hover:underline" onClick={() => run(() => del(`/teams/${t.id}/invites/${i.id}`), "Invite revoked")}>Revoke</button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <InviteForm onInvite={async (email, role) => {
                      try {
                        const r = await post<{ email: string; emailed: boolean; link: string }>(`/teams/${t.id}/invites`, { email, role });
                        setLink({ team: t.name, ...r });
                        load();
                      } catch (e) { toast((e as Error).message, "bad"); }
                    }} />
                  </>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function InviteForm({ onInvite }: { onInvite: (email: string, role: string) => Promise<void> }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [busy, setBusy] = useState(false);
  return (
    <form className="mt-3 flex gap-2" onSubmit={async (e) => { e.preventDefault(); setBusy(true); await onInvite(email.trim(), role); setBusy(false); setEmail(""); }}>
      <input className="input !py-1.5 text-sm" type="email" placeholder="Invite by email" value={email} onChange={(e) => setEmail(e.target.value)} required aria-label="Email to invite" />
      <select className="input !w-auto !py-1.5 text-sm" value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role">
        <option value="member">Member</option>
        <option value="admin">Admin</option>
      </select>
      <button className="btn-secondary btn-sm" disabled={busy || !email}>{busy ? <Spinner className="h-3.5 w-3.5" /> : <Mail className="h-3.5 w-3.5" />} Invite</button>
    </form>
  );
}

export default function TeamsPage() {
  return <Suspense fallback={<PageLoader />}><TeamsInner /></Suspense>;
}
