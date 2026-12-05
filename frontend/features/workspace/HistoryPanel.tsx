"use client";

import { useCallback, useEffect, useState } from "react";
import { DiffEditor } from "@monaco-editor/react";
import { Bot, History, RotateCcw, User } from "lucide-react";
import { get, post } from "@/lib/api";
import { languageFor, timeAgo } from "@/lib/format";
import { Modal, useDialogs } from "@/components/ui";

type Change = { id: string; action: string; path: string; new_path: string | null; source: string; reverted: boolean; created_at: string; before: string | null; after: string | null };

export function HistoryPanel({ projectId, activePath, refreshKey, onReverted }: { projectId: string; activePath: string | null; refreshKey: number; onReverted: () => void }) {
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
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-line p-3">
        <h3 className="flex items-center gap-2 text-sm font-medium"><History className="h-4 w-4 text-accent" /> Time machine</h3>
        <label className="flex items-center gap-1.5 text-xs text-mute">
          <input type="checkbox" className="accent-accent" checked={onlyFile} onChange={(e) => setOnlyFile(e.target.checked)} disabled={!activePath} /> This file only
        </label>
      </div>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {items.length === 0 && <li className="p-2 text-xs text-mute">Every save and every agent edit appears here so you can roll back.</li>}
        {items.map((c) => (
          <li key={c.id} className="rounded-md px-2 py-1.5 hover:bg-card2">
            <div className="flex items-center gap-2 text-xs">
              {c.source === "agent" ? <Bot className="h-3.5 w-3.5 text-accent" /> : <User className="h-3.5 w-3.5 text-mute" />}
              <span className="min-w-0 flex-1 truncate font-mono">{c.path}{c.new_path ? ` → ${c.new_path}` : ""}</span>
              <span className="shrink-0 text-[10px] text-mute">{timeAgo(c.created_at)}</span>
            </div>
            <div className="mt-0.5 flex items-center gap-2 pl-5 text-[11px] text-mute">
              <span className="capitalize">{c.action}</span>
              {c.reverted && <span className="chip">reverted</span>}
              {(c.before !== null || c.after !== null) && <button className="text-accent2 hover:underline" onClick={() => setView(c)}>View</button>}
              {!c.reverted && (
                <button className="flex items-center gap-0.5 text-accent2 hover:underline" onClick={async () => {
                  if (!(await confirm({ title: "Undo this change?", message: `Restore ${c.path} to how it was before this ${c.action}.`, confirmLabel: "Undo" }))) return;
                  try { await post(`/projects/${projectId}/history/${c.id}/revert`); toast("Change undone"); load(); onReverted(); }
                  catch (e) { toast((e as Error).message, "bad"); }
                }}><RotateCcw className="h-3 w-3" /> Undo</button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <Modal open={!!view} onClose={() => setView(null)} title={view ? `${view.action} · ${view.path}` : ""} wide>
        {view && (
          <div className="h-[60vh] overflow-hidden rounded-lg border border-line">
            <DiffEditor original={view.before ?? ""} modified={view.after ?? ""} language={languageFor(view.path)} theme="hive-dark"
              options={{ readOnly: true, minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false }} />
          </div>
        )}
      </Modal>
    </div>
  );
}
