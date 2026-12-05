"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { CheckCircle2, ExternalLink, Plug, RefreshCw, ShieldCheck, TriangleAlert, Unplug } from "lucide-react";
import { del, get, post } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { PageHeader } from "@/components/AppShell";
import { ErrorBox, Modal, PageLoader, Spinner, useDialogs } from "@/components/ui";

type FieldDef = { name: string; label: string; secret: boolean; placeholder: string; choices: string[] };
type Connector = {
  id: string; name: string; category: string; description: string; docs_url: string; token_url: string; least_privilege: string;
  fields: FieldDef[]; available: boolean; status_note: string; uses: string[]; oauth_connected?: boolean;
  connection: { status: string; account: string; hint: string; last_checked_at: string | null; connected_at: string } | null;
};
const ORDER = ["Code hosting", "Deployment", "Databases", "Messaging", "Design & planning", "Monitoring"];

export default function IntegrationsPage() {
  const [items, setItems] = useState<Connector[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Connector | null>(null);
  const [filter, setFilter] = useState<"all" | "connected">("all");
  const load = useCallback(() => { get<{ connectors: Connector[] }>("/connectors").then((r) => setItems(r.connectors)).catch((e) => setError(e.message)); }, []);
  useEffect(() => load(), [load]);
  if (error) return <ErrorBox message={error} />;
  if (!items) return <PageLoader />;
  const connected = items.filter((c) => c.connection);
  const shown = filter === "connected" ? connected : items;
  return (
    <div>
      <PageHeader
        title="Integrations"
        subtitle="Connect the services you build with. Hive Code checks every token with the service itself before it shows Connected, keeps tokens encrypted on the server, and never sends them to your browser or the AI."
        actions={
          <div className="flex rounded-md border border-line p-0.5 text-xs">
            {(["all", "connected"] as const).map((f) => (
              <button key={f} className={clsx("rounded px-2.5 py-1", filter === f ? "bg-card2 text-ink" : "text-mute")} onClick={() => setFilter(f)}>
                {f === "all" ? `All (${items.length})` : `Connected (${connected.length})`}
              </button>
            ))}
          </div>
        }
      />
      {ORDER.map((cat) => {
        const group = shown.filter((c) => c.category === cat);
        if (!group.length) return null;
        return (
          <section key={cat} className="mb-7">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-medium"><span className="hex inline-block h-2.5 w-2.5 bg-accent" aria-hidden /> {cat}</h2>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {group.map((c) => <Card key={c.id} c={c} onOpen={() => setOpen(c)} onChange={load} />)}
            </ul>
          </section>
        );
      })}
      {filter === "connected" && connected.length === 0 && <p className="text-sm text-mute">Nothing connected yet.</p>}
      {open && <Connect c={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load(); }} />}
    </div>
  );
}

function Card({ c, onOpen, onChange }: { c: Connector; onOpen: () => void; onChange: () => void }) {
  const { toast, confirm } = useDialogs();
  const [busy, setBusy] = useState(false);
  const conn = c.connection;
  return (
    <li className={clsx("card flex flex-col p-4", !c.available && "opacity-75")}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-medium">{c.name}</h3>
        {conn ? (
          conn.status === "connected"
            ? <span className="chip !text-ok"><CheckCircle2 className="h-3 w-3" /> Connected</span>
            : <span className="chip !text-warn"><TriangleAlert className="h-3 w-3" /> Needs attention</span>
        ) : !c.available ? <span className="chip">Not available yet</span> : null}
      </div>
      <p className="mt-1 text-[13px] text-mute">{c.description}</p>
      {conn && <p className="mt-2 text-xs text-ink/85">{conn.account} · token {conn.hint}{conn.last_checked_at && <span className="text-faint"> · checked {timeAgo(conn.last_checked_at)}</span>}</p>}
      {c.id === "github" && c.oauth_connected && !conn && <p className="mt-2 text-xs text-ok">GitHub sign-in is linked for Git push/pull (Settings).</p>}
      {!c.available && <p className="mt-2 rounded-md bg-bg2 px-2.5 py-2 text-xs text-mute">{c.status_note}</p>}
      <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
        {c.available && !conn && <button className="btn-primary btn-sm" onClick={onOpen}><Plug className="h-3.5 w-3.5" /> Connect</button>}
        {conn && (
          <>
            <button className="btn-secondary btn-sm" disabled={busy} onClick={async () => {
              setBusy(true);
              try { const r = await post<{ ok: boolean; message: string }>(`/connectors/${c.id}/check`); toast(r.message, r.ok ? "ok" : "bad"); onChange(); }
              catch (e) { toast((e as Error).message, "bad"); } finally { setBusy(false); }
            }}>{busy ? <Spinner /> : <RefreshCw className="h-3.5 w-3.5" />} Check</button>
            <button className="btn-ghost btn-sm" onClick={onOpen}>Replace token</button>
            <button className="btn-ghost btn-sm" onClick={async () => {
              if (!(await confirm({ title: `Disconnect ${c.name}?`, message: "The token is deleted from Hive Code. Revoke it on the service's site too if you no longer need it.", confirmLabel: "Disconnect", danger: true }))) return;
              await del(`/connectors/${c.id}`); toast(`${c.name} disconnected`); onChange();
            }}><Unplug className="h-3.5 w-3.5" /> Disconnect</button>
          </>
        )}
        <a className="btn-ghost btn-sm" href={c.docs_url} target="_blank" rel="noopener noreferrer">Docs <ExternalLink className="h-3 w-3" /></a>
      </div>
    </li>
  );
}

function Connect({ c, onClose, onDone }: { c: Connector; onClose: () => void; onDone: () => void }) {
  const { toast } = useDialogs();
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(c.fields.map((f) => [f.name, f.choices[0] ?? ""])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title={`Connect ${c.name}`}>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError(null);
        try { const r = await post<{ connection: { account: string } }>(`/connectors/${c.id}`, { values }); toast(`Connected as ${r.connection.account}`); onDone(); }
        catch (err) { setError((err as Error).message); } finally { setBusy(false); }
      }}>
        <div className="flex gap-2 rounded-md border border-ok/25 bg-ok/5 p-2.5 text-xs leading-relaxed text-ink/90">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" /> <span><b>Least privilege:</b> {c.least_privilege}</span>
        </div>
        <a className="inline-flex items-center gap-1 text-sm text-accent2 hover:underline" href={c.token_url} target="_blank" rel="noopener noreferrer">Create a token on {c.name} <ExternalLink className="h-3 w-3" /></a>
        {c.fields.map((f) => (
          <div key={f.name}>
            <label className="label" htmlFor={`f-${f.name}`}>{f.label}</label>
            {f.choices.length ? (
              <select id={`f-${f.name}`} className="input" value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}>
                {f.choices.map((ch) => <option key={ch}>{ch}</option>)}
              </select>
            ) : (
              <input id={`f-${f.name}`} className={clsx("input", f.secret && "font-mono")} type={f.secret ? "password" : "text"} autoComplete="off"
                placeholder={f.placeholder} value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
            )}
          </div>
        ))}
        <p className="text-xs text-faint">Hive Code makes one read-only “who am I” request to {c.name} to confirm the token, then stores it encrypted. Don&apos;t paste tokens into AI chat. See <Link className="underline" href="/docs">security notes</Link>.</p>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy && <Spinner />} Check & connect</button></div>
      </form>
    </Modal>
  );
}
