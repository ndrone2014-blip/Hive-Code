"use client";

import { useState } from "react";
import { KeyRound, Lock, Trash2 } from "lucide-react";
import { del, get, put } from "@/lib/api";
import type { ProjectRole } from "@/lib/types";
import { useDialogs } from "@/components/ui";
import { Empty, Err, PanelHeader, Section, timeAgo, useLoad } from "./common";

type EnvData = {
  variables: { name: string; hint: string; updated_at: string }[];
  required: { name: string; files: string[]; configured: boolean }[];
  missing: string[];
  can_edit: boolean;
};

/** Environment variables / secrets. Values go to the server once and are never shown again (only a masked hint). */
export function EnvEditor({ projectId, role, highlight, onChanged }: { projectId: string; role: ProjectRole; highlight?: string[]; onChanged?: () => void }) {
  const { toast, confirm } = useDialogs();
  const env = useLoad(() => (role === "viewer" ? Promise.resolve(null) : get<EnvData>(`/projects/${projectId}/env`)), [projectId, role]);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  if (role === "viewer") return <Empty>Only editors can see which variables exist, and only the owner can change them.</Empty>;
  const d = env.data;
  const canEdit = !!d?.can_edit;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await put(`/projects/${projectId}/env`, { name: name.trim(), value });
      toast(`${name.trim()} saved (encrypted)`);
      setName("");
      setValue("");
      await env.reload();
      onChanged?.();
    } catch (err) {
      toast((err as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <Err message={env.error} />
      {d && d.missing.length > 0 && (
        <div className="mb-2 rounded-md border border-warn/40 bg-warn/10 p-2 text-[11.5px]">
          <span className="font-medium text-warn">Missing:</span> {d.missing.join(", ")}
          <div className="text-mute">Your code reads {d.missing.length === 1 ? "this variable" : "these variables"} but no value is set.</div>
        </div>
      )}
      <ul className="space-y-1">
        {d?.variables.map((v) => (
          <li key={v.name} className={"group flex items-center gap-1.5 rounded border border-line bg-bg px-2 py-1 text-xs " + (highlight?.includes(v.name) ? "ring-1 ring-accent" : "")}>
            <Lock className="h-3 w-3 shrink-0 text-ok" />
            <span className="font-mono">{v.name}</span>
            <span className="ml-auto font-mono text-[11px] text-mute" title="Masked: the value is never sent back to the browser">{v.hint}</span>
            {canEdit && (
              <>
                <button className="text-[11px] text-mute hover:text-ink" onClick={() => { setName(v.name); setValue(""); }} title="Replace the value">Update</button>
                <button className="icon-btn !h-5 !w-5" aria-label={`Delete ${v.name}`} onClick={async () => {
                  if (await confirm({ title: `Delete ${v.name}?`, message: "Running bots and previews keep the old value until restarted.", confirmLabel: "Delete", danger: true })) {
                    await del(`/projects/${projectId}/env/${encodeURIComponent(v.name)}`).catch((e) => toast((e as Error).message, "bad"));
                    env.reload();
                    onChanged?.();
                  }
                }}><Trash2 className="h-3 w-3" /></button>
              </>
            )}
            <span className="sr-only">updated {timeAgo(v.updated_at)}</span>
          </li>
        ))}
        {d && d.variables.length === 0 && <li className="text-[11px] text-mute">No variables yet.</li>}
      </ul>
      {canEdit ? (
        <form className="mt-2 space-y-1.5" onSubmit={save}>
          <input className="input !py-1 font-mono text-xs" placeholder="NAME (e.g. DISCORD_TOKEN)" value={name} onChange={(e) => setName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))} aria-label="Variable name" list="hive-env-suggest" />
          <datalist id="hive-env-suggest">{d?.missing.map((m) => <option key={m} value={m} />)}</datalist>
          <input className="input !py-1 font-mono text-xs" type="password" autoComplete="off" placeholder="Value (hidden, stored encrypted)" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Variable value" />
          <button className="btn-primary btn-sm w-full" disabled={busy || !name.trim() || !value}><KeyRound className="h-3.5 w-3.5" /> Save variable</button>
          <p className="text-[10.5px] leading-4 text-mute">Values are encrypted on the server, injected only into your sandbox runs, bots and previews, masked in logs, and never sent to the AI or back to this page. Never paste tokens into chat or code.</p>
        </form>
      ) : <p className="mt-2 text-[11px] text-mute">Only the project owner can add or change values.</p>}
    </div>
  );
}

export function EnvPanel({ projectId, role }: { projectId: string; role: ProjectRole }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Environment" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section title="Variables & secrets"><EnvEditor projectId={projectId} role={role} /></Section>
      </div>
    </div>
  );
}
