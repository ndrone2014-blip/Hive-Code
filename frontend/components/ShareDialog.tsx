"use client";

import { useCallback, useEffect, useState } from "react";
import { Trash2, UserPlus, Users } from "lucide-react";
import { del, get, post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ErrorBox, Modal, Spinner, useDialogs } from "./ui";

type Share = { id: string; type: "user" | "team"; name: string; email?: string; team_id?: string; role: "viewer" | "editor" };
type Shares = { owner: { name: string; email: string }; shares: Share[]; can_manage: boolean };
type Team = { id: string; name: string };

export function ShareDialog({ projectId, projectName, open, onClose, onLeft }: { projectId: string | null; projectName: string; open: boolean; onClose: () => void; onLeft?: () => void }) {
  const { user } = useAuth();
  const { toast, confirm } = useDialogs();
  const [data, setData] = useState<Shares | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [target, setTarget] = useState("");
  const [role, setRole] = useState<"viewer" | "editor">("viewer");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!projectId) return;
    setData(null);
    get<Shares>(`/projects/${projectId}/shares`).then(setData).catch((e) => setError(e.message));
  }, [projectId]);
  useEffect(() => { if (open) { load(); setError(null); get<{ teams: Team[] }>("/teams").then((r) => setTeams(r.teams)).catch(() => setTeams([])); } }, [open, load]);

  async function add(body: Record<string, unknown>) {
    if (!projectId) return;
    setBusy(true);
    setError(null);
    try {
      setData(await post<Shares>(`/projects/${projectId}/shares`, body));
      setTarget("");
      toast("Sharing updated");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const team = teams.find((t) => `team:${t.id}` === target);
  return (
    <Modal open={open} onClose={onClose} title={`Share “${projectName}”`}>
      {!data && !error && <Spinner />}
      <ErrorBox message={error} className="mb-3" />
      {data && (
        <>
          {data.can_manage && (
            <form className="mb-4 flex flex-wrap gap-2" onSubmit={(e) => {
              e.preventDefault();
              if (team) add({ team_id: team.id, role });
              else if (target.includes("@")) add({ email: target.trim(), role });
              else setError("Enter an email address or pick a team.");
            }}>
              <input className="input min-w-0 flex-1" list="share-teams" placeholder="Email address, or pick a team" value={team ? team.name : target}
                onChange={(e) => { const t = teams.find((x) => x.name === e.target.value); setTarget(t ? `team:${t.id}` : e.target.value); }} aria-label="Share with" />
              <datalist id="share-teams">{teams.map((t) => <option key={t.id} value={t.name}>Team</option>)}</datalist>
              <select className="input !w-auto" value={role} onChange={(e) => setRole(e.target.value as "viewer" | "editor")} aria-label="Role">
                <option value="viewer">Can view</option>
                <option value="editor">Can edit</option>
              </select>
              <button className="btn-primary" disabled={busy || !target}>{busy ? <Spinner className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />} Share</button>
            </form>
          )}
          <p className="mb-2 text-xs text-mute">
            Viewers can read files, run code in their own browser and ask the AI questions. Editors can also edit, run in the sandbox and use Git.
            Only the owner can deploy, change secrets, push to GitHub or delete.
          </p>
          <ul className="divide-y divide-line rounded-lg border border-line text-sm">
            <li className="flex items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate">{data.owner.name} <span className="text-mute">{data.owner.email}</span></span>
              <span className="chip">Owner</span>
            </li>
            {data.shares.map((s) => (
              <li key={s.id} className="flex items-center gap-2 px-3 py-2">
                {s.type === "team" && <Users className="h-4 w-4 shrink-0 text-mute" aria-label="Team" />}
                <span className="min-w-0 flex-1 truncate">{s.name} {s.email && <span className="text-mute">{s.email}</span>}</span>
                {data.can_manage ? (
                  <select className="rounded border border-line bg-bg px-1 py-0.5 text-xs" value={s.role} aria-label={`Role for ${s.name}`}
                    onChange={(e) => add(s.type === "team" ? { team_id: s.team_id, role: e.target.value } : { email: s.email, role: e.target.value })}>
                    <option value="viewer">Can view</option>
                    <option value="editor">Can edit</option>
                  </select>
                ) : <span className="chip">{s.role === "editor" ? "Can edit" : "Can view"}</span>}
                {(data.can_manage || (s.type === "user" && s.email === user?.email)) && (
                  <button className="icon-btn" aria-label={data.can_manage ? `Remove ${s.name}` : "Leave this project"} title={data.can_manage ? "Remove access" : "Leave this project"}
                    onClick={async () => {
                      const leaving = !data.can_manage;
                      if (leaving && !(await confirm({ title: "Leave this project?", message: "You'll lose access until the owner shares it again.", confirmLabel: "Leave", danger: true }))) return;
                      try {
                        await del(`/projects/${projectId}/shares/${s.id}`);
                        if (leaving) { onClose(); onLeft?.(); } else load();
                      } catch (e) { toast((e as Error).message, "bad"); }
                    }}><Trash2 className="h-4 w-4" /></button>
                )}
              </li>
            ))}
            {data.shares.length === 0 && <li className="px-3 py-2 text-xs text-mute">Not shared with anyone yet.</li>}
          </ul>
        </>
      )}
    </Modal>
  );
}
