"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { CheckCircle2, ExternalLink, FolderPlus, KeyRound, Search, Trash2, X, XCircle, Zap } from "lucide-react";
import { del, get, post } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import type { Project } from "@/lib/types";
import { PageHeader } from "@/components/AppShell";
import { EmptyState, ErrorBox, Modal, PageLoader, Spinner, useDialogs } from "@/components/ui";
import { PriceBadge } from "@/components/hub";

type Api = {
  id: string; name: string; category: string; description: string; pricing: string; pricing_note: string; auth: "api_key" | "none";
  env_var: string | null; key_prefix: string[]; docs_url: string; signup_url: string; source_url: string;
  test: { url: string } | null; tags: string[]; verified: string | null;
};
type Conn = {
  id: string; api_id: string; label: string; hint: string; env_var: string; last_tested_at: string | null; last_test_ok: boolean | null;
  last_test_message: string | null; projects: { project_id: string; env_var: string }[];
};
const PRICING_FILTERS = [["all", "Any price"], ["free", "Free"], ["limited", "Limited free"], ["trial", "Trial / dev only"], ["subscription", "Subscription"]] as const;

export default function ApiHubPage() {
  const [apis, setApis] = useState<Api[] | null>(null);
  const [cats, setCats] = useState<string[]>([]);
  const [conns, setConns] = useState<Conn[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [price, setPrice] = useState("all");
  const [noKey, setNoKey] = useState(false);
  const [adding, setAdding] = useState<Api | null>(null);
  const [assigning, setAssigning] = useState<Conn | null>(null);

  const load = useCallback(() => {
    Promise.all([get<{ apis: Api[]; categories: string[] }>("/hub/apis"), get<Conn[]>("/hub/connections"), get<Project[]>("/projects")])
      .then(([a, c, p]) => { setApis(a.apis); setCats(a.categories); setConns(c); setProjects(p); })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => load(), [load]);

  const shown = useMemo(() => (apis || []).filter((a) =>
    (cat === "all" || a.category === cat) && (price === "all" || a.pricing === price) && (!noKey || a.auth === "none") &&
    (!q || `${a.name} ${a.description} ${a.category} ${a.tags.join(" ")}`.toLowerCase().includes(q.toLowerCase()))), [apis, cat, price, noKey, q]);

  if (error) return <ErrorBox message={error} />;
  if (!apis) return <PageLoader />;
  const byId = Object.fromEntries(apis.map((a) => [a.id, a]));

  return (
    <div>
      <PageHeader title="API Hub" subtitle="Useful APIs for your projects, with honest labels for what is actually free. Save a key once (encrypted on the server), test it, then hand it to any project as an environment variable." />

      {conns.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-medium">Your keys</h2>
          <ul className="grid gap-2.5 md:grid-cols-2">
            {conns.map((c) => <KeyCard key={c.id} c={c} api={byId[c.api_id]} projects={projects} onChange={load} onAssign={() => setAssigning(c)} />)}
          </ul>
        </section>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <input className="input !pl-8" placeholder="Search APIs (weather, crypto, translation…)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search APIs" />
        </div>
        <select className="input !w-auto" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Filter by price">
          {PRICING_FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <label className="flex items-center gap-1.5 text-xs text-mute"><input type="checkbox" className="accent-[var(--color-accent)]" checked={noKey} onChange={(e) => setNoKey(e.target.checked)} /> No key needed</label>
      </div>
      <div className="mb-5 flex flex-wrap gap-1.5">
        {["all", ...cats].map((c) => (
          <button key={c} onClick={() => setCat(c)} className={clsx("chip cursor-pointer !px-2.5 !py-1 !text-xs", cat === c && "chip-accent")}>{c === "all" ? "All categories" : c}</button>
        ))}
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={Search} title="No APIs match" text="Try another search or clear the filters." />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((a) => {
            const mine = conns.filter((c) => c.api_id === a.id);
            return (
              <li key={a.id} className="card flex flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] uppercase tracking-wide text-faint">{a.category}</div>
                    <h3 className="mt-0.5 font-medium">{a.name}</h3>
                  </div>
                  <PriceBadge kind={a.pricing} />
                </div>
                <p className="mt-1.5 text-[13px] text-mute">{a.description}</p>
                <p className="mt-2 rounded-md bg-bg2 px-2.5 py-2 text-xs leading-relaxed text-ink/85">{a.pricing_note}</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {a.auth === "none" && <span className="chip">no key</span>}
                  {a.tags.filter((t) => t !== "no key").map((t) => <span key={t} className="chip">{t}</span>)}
                  {mine.length > 0 && <span className="chip !text-ok"><CheckCircle2 className="h-3 w-3" /> key saved</span>}
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-3">
                  {a.auth === "api_key" ? (
                    <button className="btn-primary btn-sm" onClick={() => setAdding(a)}><KeyRound className="h-3.5 w-3.5" /> Add key</button>
                  ) : a.test ? <KeylessTest api={a} /> : null}
                  <a className="btn-ghost btn-sm" href={a.auth === "api_key" ? a.signup_url : a.docs_url} target="_blank" rel="noopener noreferrer">{a.auth === "api_key" ? "Get a key" : "Docs"} <ExternalLink className="h-3 w-3" /></a>
                  {a.auth === "api_key" && <a className="btn-ghost btn-sm" href={a.docs_url} target="_blank" rel="noopener noreferrer">Docs <ExternalLink className="h-3 w-3" /></a>}
                </div>
                <div className="mt-2 text-[10.5px] text-faint">
                  {a.verified ? <>Pricing checked {a.verified} · </> : <>Pricing not re-checked yet, confirm on their site · </>}
                  <a className="hover:text-mute hover:underline" href={a.source_url} target="_blank" rel="noopener noreferrer">source</a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {adding && <AddKey api={adding} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); load(); }} />}
      {assigning && <Assign conn={assigning} projects={projects} onClose={() => setAssigning(null)} onSaved={() => { setAssigning(null); load(); }} />}
    </div>
  );
}

function TestResult({ ok, message, at }: { ok: boolean | null; message: string | null; at: string | null }) {
  if (ok === null) return <span className="text-xs text-faint">Not tested</span>;
  return (
    <span className={clsx("inline-flex items-center gap-1 text-xs", ok ? "text-ok" : "text-[#f08a82]")} title={message || ""}>
      {ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />} {ok ? "Working" : message} {at && <span className="text-faint">· {timeAgo(at)}</span>}
    </span>
  );
}

function KeylessTest({ api }: { api: Api }) {
  const [state, setState] = useState<{ ok: boolean; message: string } | "running" | null>(null);
  return (
    <>
      <button className="btn-secondary btn-sm" disabled={state === "running"} onClick={async () => {
        setState("running");
        try { setState(await post(`/hub/apis/${api.id}/test`)); } catch (e) { setState({ ok: false, message: (e as Error).message }); }
      }}>{state === "running" ? <Spinner /> : <Zap className="h-3.5 w-3.5" />} Try it</button>
      {state && state !== "running" && <TestResult ok={state.ok} message={state.message} at={null} />}
    </>
  );
}

function KeyCard({ c, api, projects, onChange, onAssign }: { c: Conn; api?: Api; projects: Project[]; onChange: () => void; onAssign: () => void }) {
  const { toast, confirm } = useDialogs();
  const [busy, setBusy] = useState(false);
  return (
    <li className="card p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-medium">{c.label} {api && <PriceBadge kind={api.pricing} />}</div>
          <div className="mt-0.5 text-xs text-mute">Key {c.hint} · as <span className="font-mono">{c.env_var}</span></div>
        </div>
        <button className="icon-btn" aria-label={`Remove ${c.label} key`} onClick={async () => {
          if (!(await confirm({ title: `Remove the ${c.label} key?`, message: "It is deleted from Hive Code and from every project it was given to.", confirmLabel: "Remove", danger: true }))) return;
          await del(`/hub/connections/${c.id}`); onChange(); toast("Key removed");
        }}><Trash2 className="h-3.5 w-3.5" /></button>
      </div>
      <div className="mt-2"><TestResult ok={c.last_test_ok} message={c.last_test_message} at={c.last_tested_at} /></div>
      {c.projects.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {c.projects.map((p) => (
            <span key={p.project_id} className="chip">
              {projects.find((x) => x.id === p.project_id)?.name ?? "project"} · {p.env_var}
              <button aria-label="Remove from project" className="hover:text-ink" onClick={async () => { await del(`/hub/connections/${c.id}/assign/${p.project_id}`); onChange(); }}><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      )}
      <div className="mt-3 flex gap-1.5">
        {api?.test && (
          <button className="btn-secondary btn-sm" disabled={busy} onClick={async () => {
            setBusy(true);
            try { await post(`/hub/connections/${c.id}/test`); onChange(); } catch (e) { toast((e as Error).message, "bad"); } finally { setBusy(false); }
          }}>{busy ? <Spinner /> : <Zap className="h-3.5 w-3.5" />} Test</button>
        )}
        <button className="btn-ghost btn-sm" onClick={onAssign}><FolderPlus className="h-3.5 w-3.5" /> Use in a project</button>
      </div>
    </li>
  );
}

function AddKey({ api, onClose, onSaved }: { api: Api; onClose: () => void; onSaved: () => void }) {
  const { toast } = useDialogs();
  const [key, setKey] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title={`Add your ${api.name} key`}>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError(null);
        try {
          const c = await post<Conn>("/hub/connections", { api_id: api.id, api_key: key, label });
          toast(c.last_test_ok === false ? `Saved, but the test failed: ${c.last_test_message}` : c.last_test_ok ? "Saved and working" : "Saved", c.last_test_ok === false ? "bad" : "ok");
          onSaved();
        } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
      }}>
        <p className="text-sm text-mute">{api.pricing_note}</p>
        <a className="inline-flex items-center gap-1 text-sm text-accent2 hover:underline" href={api.signup_url} target="_blank" rel="noopener noreferrer">Get a key from {api.name} <ExternalLink className="h-3 w-3" /></a>
        <input className="input" placeholder={`Name (optional, e.g. "${api.name} – school project")`} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} aria-label="Name" />
        <input className="input font-mono" type="password" autoComplete="off" placeholder={api.key_prefix.length ? `Starts with ${api.key_prefix.join(" or ")}` : "Paste the key"} value={key} onChange={(e) => setKey(e.target.value)} aria-label="API key" />
        <p className="text-xs text-faint">Encrypted on the server. You will only ever see the last few characters again. It is never sent to the AI.</p>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || key.length < 8}>{busy && <Spinner />} Save{api.test ? " & test" : ""}</button></div>
      </form>
    </Modal>
  );
}

function Assign({ conn, projects, onClose, onSaved }: { conn: Conn; projects: Project[]; onClose: () => void; onSaved: () => void }) {
  const editable = projects.filter((p) => p.role !== "viewer");
  const [pid, setPid] = useState(editable[0]?.id || "");
  const [env, setEnv] = useState(conn.env_var);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title={`Use ${conn.label} in a project`}>
      {editable.length === 0 ? <p className="text-sm text-mute">Create a project first.</p> : (
        <form className="space-y-3" onSubmit={async (e) => {
          e.preventDefault(); setError(null);
          try { await post(`/hub/connections/${conn.id}/assign`, { project_id: pid, env_var: env }); onSaved(); } catch (err) { setError((err as Error).message); }
        }}>
          <select className="input" value={pid} onChange={(e) => setPid(e.target.value)} aria-label="Project">{editable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <input className="input font-mono" value={env} onChange={(e) => setEnv(e.target.value.toUpperCase())} aria-label="Environment variable name" />
          <p className="text-xs text-faint">The key is copied into the project&apos;s encrypted Environment variables as <span className="font-mono">{env}</span>, so your code can read it (for example <span className="font-mono">os.environ[&quot;{env}&quot;]</span>).</p>
          <ErrorBox message={error} />
          <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary">Add to project</button></div>
        </form>
      )}
    </Modal>
  );
}
