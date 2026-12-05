"use client";

import { useCallback, useEffect, useState } from "react";
import clsx from "clsx";
import { SafeDiffEditor } from "@/components/SafeDiffEditor";
import { Archive, Bot, Camera, Download, GitBranch, History, RotateCcw, Trash2, Undo2, User } from "lucide-react";
import { del, get, post } from "@/lib/api";
import { languageFor, timeAgo } from "@/lib/format";
import type { ProjectRole } from "@/lib/types";
import { Modal, Spinner, useDialogs } from "@/components/ui";
import { PatchView } from "./PatchView";

type Change = { id: string; action: string; path: string; new_path: string | null; source: string; reverted: boolean; created_at: string; before: string | null; after: string | null };
type Snap = { id: string; label: string; reason: string; size_bytes: number; file_count: number; created_at: string };
type Deleted = { change_id: string; path: string; deleted_at: string; source: string; recoverable: boolean; size: number };
type Tab = "changes" | "snapshots" | "deleted";

const SOURCE_ICON: Record<string, React.ElementType> = { agent: Bot, git: GitBranch };

export function HistoryPanel({ projectId, activePath, refreshKey, onReverted, role = "owner" }: {
  projectId: string; activePath: string | null; refreshKey: number; onReverted: () => void; role?: ProjectRole;
}) {
  const [tab, setTab] = useState<Tab>("changes");
  const canEdit = role !== "viewer";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <h3 className="flex items-center gap-2 text-sm font-medium"><History className="h-4 w-4 text-accent" /> Time machine</h3>
      </div>
      <div className="flex border-b border-line text-[11px]" role="tablist" aria-label="History views">
        {([["changes", "Changes"], ["snapshots", "Snapshots"], ["deleted", "Deleted files"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={clsx("-mb-px flex-1 border-b-2 py-1.5", tab === k ? "border-accent text-ink" : "border-transparent text-mute hover:text-ink")}>{l}</button>
        ))}
      </div>
      {tab === "changes" && <Changes projectId={projectId} activePath={activePath} refreshKey={refreshKey} onReverted={onReverted} canEdit={canEdit} />}
      {tab === "snapshots" && <Snapshots projectId={projectId} refreshKey={refreshKey} onRestored={onReverted} canEdit={canEdit} isOwner={role === "owner"} />}
      {tab === "deleted" && <DeletedFiles projectId={projectId} refreshKey={refreshKey} onRestored={onReverted} canEdit={canEdit} />}
    </div>
  );
}

function Changes({ projectId, activePath, refreshKey, onReverted, canEdit }: { projectId: string; activePath: string | null; refreshKey: number; onReverted: () => void; canEdit: boolean }) {
  const [onlyFile, setOnlyFile] = useState(false);
  const [items, setItems] = useState<Change[]>([]);
  const [view, setView] = useState<Change | null>(null);
  const { toast, confirm } = useDialogs();

  const load = useCallback(() => {
    const q = onlyFile && activePath ? `?path=${encodeURIComponent(activePath)}` : "";
    get<Change[]>(`/projects/${projectId}/history${q}`).then(setItems).catch(() => undefined);
  }, [projectId, activePath, onlyFile]);
  useEffect(load, [load, refreshKey]);

  return (
    <>
      <label className="flex items-center gap-1.5 border-b border-line/60 px-3 py-1.5 text-xs text-mute">
        <input type="checkbox" className="accent-accent" checked={onlyFile} onChange={(e) => setOnlyFile(e.target.checked)} disabled={!activePath} /> Only {activePath ? <code className="truncate">{activePath}</code> : "the open file"}
      </label>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {items.length === 0 && <li className="p-2 text-xs text-mute">Every save, agent edit and Git checkout appears here so you can roll back.</li>}
        {items.map((c) => {
          const Icon = SOURCE_ICON[c.source] || User;
          return (
            <li key={c.id} className="rounded-md px-2 py-1.5 hover:bg-card2">
              <div className="flex items-center gap-2 text-xs">
                <Icon className={clsx("h-3.5 w-3.5", c.source === "agent" ? "text-accent" : "text-mute")} aria-label={c.source} />
                <span className="min-w-0 flex-1 truncate font-mono">{c.path}{c.new_path ? ` → ${c.new_path}` : ""}</span>
                <span className="shrink-0 text-[10px] text-mute">{timeAgo(c.created_at)}</span>
              </div>
              <div className="mt-0.5 flex items-center gap-2 pl-5 text-[11px] text-mute">
                <span className="capitalize">{c.action}</span>
                {c.reverted && <span className="chip">reverted</span>}
                {(c.before !== null || c.after !== null) && <button className="text-accent2 hover:underline" onClick={() => setView(c)}>View</button>}
                {!c.reverted && canEdit && (
                  <button className="flex items-center gap-0.5 text-accent2 hover:underline" onClick={async () => {
                    if (!(await confirm({ title: "Undo this change?", message: `Restore ${c.path} to how it was before this ${c.action}.`, confirmLabel: "Undo" }))) return;
                    try { await post(`/projects/${projectId}/history/${c.id}/revert`); toast("Change undone"); load(); onReverted(); }
                    catch (e) { toast((e as Error).message, "bad"); }
                  }}><RotateCcw className="h-3 w-3" /> Undo</button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <Modal open={!!view} onClose={() => setView(null)} title={view ? `${view.action} · ${view.path}` : ""} wide>
        {view && (
          <div className="h-[60vh] overflow-hidden rounded-lg border border-line">
            <SafeDiffEditor original={view.before ?? ""} modified={view.after ?? ""} language={languageFor(view.path)} theme="hive-dark"
              options={{ readOnly: true, minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false }} />
          </div>
        )}
      </Modal>
    </>
  );
}

function Snapshots({ projectId, refreshKey, onRestored, canEdit, isOwner }: { projectId: string; refreshKey: number; onRestored: () => void; canEdit: boolean; isOwner: boolean }) {
  const { toast, confirm, prompt } = useDialogs();
  const [data, setData] = useState<{ snapshots: Snap[]; retention: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [compare, setCompare] = useState<{ snap: Snap; files: { path: string; status: string }[] | null; patch?: string; path?: string } | null>(null);

  const load = useCallback(() => {
    get<{ snapshots: Snap[]; retention: number }>(`/projects/${projectId}/snapshots`).then(setData).catch(() => setData({ snapshots: [], retention: 0 }));
  }, [projectId]);
  useEffect(load, [load, refreshKey]);

  async function openCompare(s: Snap) {
    setCompare({ snap: s, files: null });
    try {
      const r = await get<{ files: { path: string; status: string }[] }>(`/projects/${projectId}/snapshots/${s.id}/diff`);
      setCompare({ snap: s, files: r.files });
    } catch (e) { setCompare(null); toast((e as Error).message, "bad"); }
  }
  async function openFileDiff(path: string) {
    if (!compare) return;
    try {
      const r = await get<{ diff: string; binary: boolean }>(`/projects/${projectId}/snapshots/${compare.snap.id}/diff?path=${encodeURIComponent(path)}`);
      setCompare({ ...compare, path, patch: r.binary ? "(binary file: no text diff)" : r.diff });
    } catch (e) { toast((e as Error).message, "bad"); }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      {canEdit && (
        <button className="btn-secondary btn-sm mb-2 w-full" disabled={busy === "new"} onClick={async () => {
          const label = await prompt({ title: "Take a snapshot", label: "Label (optional)", placeholder: "Before the big refactor" });
          if (label === null) return;
          setBusy("new");
          try { await post(`/projects/${projectId}/snapshots`, { label }); toast("Snapshot saved"); load(); }
          catch (e) { toast((e as Error).message, "bad"); }
          finally { setBusy(null); }
        }}>{busy === "new" ? <Spinner className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />} Take snapshot</button>
      )}
      {data && <p className="mb-2 px-1 text-[10px] text-mute">Hive also snapshots automatically before Git checkouts, merges, pulls and restores. Up to {data.retention} are kept per project; the oldest automatic ones go first.</p>}
      {!data && <div className="p-2"><Spinner /></div>}
      {data?.snapshots.length === 0 && <p className="px-1 text-xs text-mute">No snapshots yet.</p>}
      <ul className="space-y-1">
        {data?.snapshots.map((s) => (
          <li key={s.id} className="rounded-md border border-line/70 px-2 py-1.5 text-xs">
            <div className="flex items-center gap-2">
              <Archive className="h-3.5 w-3.5 shrink-0 text-mute" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{s.label}</span>
              <span className="shrink-0 text-[10px] text-mute">{timeAgo(s.created_at)}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 pl-5 text-[11px] text-mute">
              <span>{s.file_count} files · {s.reason}</span>
              <button className="text-accent2 hover:underline" onClick={() => openCompare(s)}>Compare</button>
              <a className="inline-flex items-center gap-0.5 text-accent2 hover:underline" href={`/api/projects/${projectId}/snapshots/${s.id}/download`}><Download className="h-3 w-3" /> Download</a>
              {canEdit && (
                <button className="inline-flex items-center gap-0.5 text-accent2 hover:underline" disabled={busy === s.id} onClick={async () => {
                  if (!(await confirm({ title: "Restore this snapshot?", message: "Every file goes back to how it was in this snapshot. Hive snapshots the current state first, so you can undo this.", confirmLabel: "Restore" }))) return;
                  setBusy(s.id);
                  try { const r = await post<{ written: number; deleted: number }>(`/projects/${projectId}/snapshots/${s.id}/restore`); toast(`Restored: ${r.written} written, ${r.deleted} removed`); load(); onRestored(); }
                  catch (e) { toast((e as Error).message, "bad"); }
                  finally { setBusy(null); }
                }}><Undo2 className="h-3 w-3" /> Restore</button>
              )}
              {isOwner && (
                <button className="inline-flex items-center gap-0.5 text-bad hover:underline" onClick={async () => {
                  if (!(await confirm({ title: "Delete this snapshot?", message: s.label, confirmLabel: "Delete", danger: true }))) return;
                  try { await del(`/projects/${projectId}/snapshots/${s.id}`); load(); }
                  catch (e) { toast((e as Error).message, "bad"); }
                }}><Trash2 className="h-3 w-3" /> Delete</button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <Modal open={!!compare} onClose={() => setCompare(null)} title={compare ? `Snapshot “${compare.snap.label}” ↔ now` : ""} wide>
        {compare && !compare.files && <Spinner />}
        {compare?.files && compare.files.length === 0 && <p className="text-sm text-mute">Nothing has changed since this snapshot.</p>}
        {compare?.files && compare.files.length > 0 && (
          <div className="flex h-[60vh] gap-3">
            <ul className="w-60 shrink-0 space-y-0.5 overflow-y-auto text-xs">
              {compare.files.map((f) => (
                <li key={f.path}>
                  <button className={clsx("w-full rounded px-2 py-1 text-left hover:bg-card2", compare.path === f.path && "bg-card2")} onClick={() => openFileDiff(f.path)}>
                    <div className="truncate font-mono">{f.path}</div>
                    <div className={clsx("text-[10px]", f.status === "changed" ? "text-accent2" : f.status.startsWith("added") ? "text-ok" : "text-bad")}>{f.status}</div>
                  </button>
                </li>
              ))}
            </ul>
            <div className="min-w-0 flex-1">{compare.patch !== undefined ? <PatchView patch={compare.patch} className="h-full" /> : <p className="text-sm text-mute">Pick a file to see what changed.</p>}</div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function DeletedFiles({ projectId, refreshKey, onRestored, canEdit }: { projectId: string; refreshKey: number; onRestored: () => void; canEdit: boolean }) {
  const { toast } = useDialogs();
  const [files, setFiles] = useState<Deleted[] | null>(null);
  const load = useCallback(() => {
    get<{ files: Deleted[] }>(`/projects/${projectId}/deleted`).then((r) => setFiles(r.files)).catch(() => setFiles([]));
  }, [projectId]);
  useEffect(load, [load, refreshKey]);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      {!files && <Spinner />}
      {files?.length === 0 && <p className="px-1 text-xs text-mute">No deleted files to recover.</p>}
      <ul className="space-y-1">
        {files?.map((f) => (
          <li key={f.change_id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-card2">
            <Trash2 className="h-3.5 w-3.5 shrink-0 text-mute" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono">{f.path}</div>
              <div className="text-[10px] text-mute">deleted {timeAgo(f.deleted_at)} by {f.source}</div>
            </div>
            {canEdit && f.recoverable ? (
              <button className="btn-ghost btn-sm" onClick={async () => {
                try { await post(`/projects/${projectId}/deleted/${f.change_id}/restore`); toast(`Restored ${f.path}`); load(); onRestored(); }
                catch (e) { toast((e as Error).message, "bad"); }
              }}><Undo2 className="h-3.5 w-3.5" /> Restore</button>
            ) : !f.recoverable ? <span className="text-[10px] text-mute">binary, not recoverable</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
