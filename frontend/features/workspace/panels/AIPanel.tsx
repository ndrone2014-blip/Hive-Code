"use client";

import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Pencil, Pin, ShieldCheck, Trash2 } from "lucide-react";
import { del, get, post, put } from "@/lib/api";
import type { ProjectRole, ProviderInfo } from "@/lib/types";
import { useDialogs } from "@/components/ui";
import { Empty, Err, PanelHeader, Section, useLoad } from "./common";

type Memory = { id: string; kind: string; content: string; pinned: boolean; updated_at: string };
type Policy = { enabled: boolean; providers: string[] | null; exclude: string[]; always_excluded: string[] };
const KINDS = ["decision", "convention", "note", "todo"] as const;

/** Project AI memory (what the assistant should remember) and AI privacy (who may see the code). */
export function AIPanel({ projectId, role }: { projectId: string; role: ProjectRole }) {
  const mem = useLoad(() => get<Memory[]>(`/projects/${projectId}/memory`), [projectId]);
  const policy = useLoad(() => get<Policy>(`/projects/${projectId}/ai-policy`), [projectId]);
  const providers = useLoad(() => get<{ providers: ProviderInfo[] }>("/ai/providers").then((r) => r.providers), []);
  const canEdit = role !== "viewer";
  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="AI memory & privacy" onRefresh={() => { mem.reload(); policy.reload(); }} loading={mem.loading} />
      <div className="min-h-0 flex-1 overflow-auto">
        <MemorySection projectId={projectId} canEdit={canEdit} items={mem.data} error={mem.error} reload={mem.reload} />
        {policy.data && <PrivacySection projectId={projectId} isOwner={role === "owner"} policy={policy.data} providers={providers.data || []} onSaved={(p) => policy.setData(p)} />}
        <Err message={policy.error} />
      </div>
    </div>
  );
}

function MemorySection({ projectId, canEdit, items, error, reload }: { projectId: string; canEdit: boolean; items: Memory[] | null; error: string | null; reload: () => void }) {
  const { toast, confirm } = useDialogs();
  const [kind, setKind] = useState<string>("convention");
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editing) await put(`/projects/${projectId}/memory/${editing}`, { kind, content: text });
      else await post(`/projects/${projectId}/memory`, { kind, content: text });
      setText(""); setEditing(null); reload();
    } catch (err) { toast((err as Error).message, "bad"); }
  }

  return (
    <Section title="Memory" right={<span className="text-[10.5px] text-faint">{items?.length ?? 0}/50</span>}>
      <p className="mb-2 text-[11.5px] leading-relaxed text-mute">Things the AI should always know about this project. Everyone on the project can read them; never put secrets here.</p>
      <Err message={error} />
      {items && items.length === 0 && <Empty>Nothing saved yet. Try “We use FastAPI and pytest” or “Never change the database schema without a migration”.</Empty>}
      <ul className="space-y-1">
        {items?.map((m) => (
          <li key={m.id} className="group rounded border border-line bg-bg px-2 py-1.5 text-xs">
            <div className="flex items-center gap-1.5">
              <span className={clsx("chip !py-0 !text-[10px]", m.kind === "decision" && "chip-accent")}>{m.kind}</span>
              {m.pinned && <Pin className="h-3 w-3 text-accent2" aria-label="pinned" />}
              {canEdit && (
                <span className="ml-auto flex opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  <button className="icon-btn !h-5 !w-5" aria-label="Edit memory" onClick={() => { setEditing(m.id); setKind(m.kind); setText(m.content); }}><Pencil className="h-3 w-3" /></button>
                  <button className="icon-btn !h-5 !w-5" aria-label="Delete memory" onClick={async () => {
                    if (!(await confirm({ title: "Delete this memory?", message: m.content.slice(0, 140), confirmLabel: "Delete", danger: true }))) return;
                    await del(`/projects/${projectId}/memory/${m.id}`); reload();
                  }}><Trash2 className="h-3 w-3" /></button>
                </span>
              )}
            </div>
            <p className="mt-1 whitespace-pre-wrap leading-snug">{m.content}</p>
          </li>
        ))}
      </ul>
      {canEdit && (
        <form className="mt-2 space-y-1.5" onSubmit={save}>
          <div className="flex gap-1">
            {KINDS.map((k) => (
              <button type="button" key={k} onClick={() => setKind(k)} className={clsx("chip cursor-pointer", kind === k && "chip-accent")}>{k}</button>
            ))}
          </div>
          <textarea className="input min-h-16 text-xs" maxLength={1000} placeholder="Something the AI should remember…" value={text} onChange={(e) => setText(e.target.value)} aria-label="New memory" />
          <div className="flex gap-1">
            <button className="btn-primary btn-sm" disabled={text.trim().length < 2}>{editing ? "Save changes" : "Remember"}</button>
            {editing && <button type="button" className="btn-ghost btn-sm" onClick={() => { setEditing(null); setText(""); }}>Cancel</button>}
          </div>
        </form>
      )}
    </Section>
  );
}

function PrivacySection({ projectId, isOwner, policy, providers, onSaved }: { projectId: string; isOwner: boolean; policy: Policy; providers: ProviderInfo[]; onSaved: (p: Policy) => void }) {
  const { toast } = useDialogs();
  const [exclude, setExclude] = useState(policy.exclude.join("\n"));
  async function save(next: Partial<Policy>) {
    try {
      const body = { enabled: next.enabled ?? policy.enabled, providers: next.providers === undefined ? policy.providers : next.providers,
                     exclude: (next.exclude ?? exclude.split("\n")).map((s) => s.trim()).filter(Boolean) };
      onSaved(await put<Policy>(`/projects/${projectId}/ai-policy`, body));
      toast("AI privacy saved");
    } catch (e) { toast((e as Error).message, "bad"); }
  }
  const allowed = policy.providers;
  return (
    <Section title="Privacy">
      <label className="flex items-center justify-between gap-2 rounded border border-line bg-bg px-2 py-1.5 text-xs">
        <span className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5 text-ok" /> AI can read this project</span>
        <input type="checkbox" disabled={!isOwner} checked={policy.enabled} onChange={(e) => save({ enabled: e.target.checked })} className="accent-[var(--color-accent)]" />
      </label>
      <div className="mt-2 text-[11px] font-medium text-mute">Providers allowed to receive this project&apos;s code</div>
      <ul className="mt-1 grid grid-cols-2 gap-1">
        {providers.map((p) => {
          const on = allowed === null || allowed.includes(p.name);
          return (
            <li key={p.name}>
              <label className="flex items-center gap-1.5 text-[11.5px]">
                <input type="checkbox" disabled={!isOwner || !policy.enabled} checked={on} className="accent-[var(--color-accent)]" onChange={(e) => {
                  const base = allowed ?? providers.map((x) => x.name);
                  const nextList = e.target.checked ? [...base, p.name] : base.filter((n) => n !== p.name);
                  save({ providers: nextList.length === providers.length ? null : nextList });
                }} />
                {p.label}
              </label>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 text-[11px] font-medium text-mute">Never send these files to AI (one pattern per line)</div>
      <textarea className="input mt-1 min-h-14 font-mono text-[11px]" disabled={!isOwner} placeholder={"private/\n*.csv"} value={exclude} onChange={(e) => setExclude(e.target.value)} aria-label="Excluded file patterns" />
      {isOwner && <button className="btn-secondary btn-sm mt-1.5" onClick={() => save({})}>Save patterns</button>}
      <p className="mt-2 text-[10.5px] leading-relaxed text-faint">
        Always excluded: {policy.always_excluded.join(" ")}. {!isOwner && "Only the project owner can change privacy settings. "}
        Manage keys and order on <Link className="text-accent2 hover:underline" href="/ai-providers">AI Providers</Link>.
      </p>
    </Section>
  );
}
