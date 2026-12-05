"use client";

import { useState } from "react";
import clsx from "clsx";
import { Database, Loader2, Play, Send, Table2, Webhook } from "lucide-react";
import { get, post } from "@/lib/api";
import type { RuntimeStatus } from "@/lib/types";
import { Mermaid } from "@/components/Mermaid";
import { Empty, Err, PanelHeader, Section, useLoad } from "./common";

type DbOverview = {
  models: { name: string; table: string; file: string; line: number; orm: string; fields: { name: string; type: string; primary_key?: boolean }[] }[];
  er_diagram: string; sqlite_files: string[]; migrations: string[]; connection_hints: { path: string; kind: string }[];
};
type SqliteSchema = { tables: { name: string; columns: { name: string; type: string; pk: boolean; notnull: boolean }[]; rows: number | null }[]; er_diagram: string };
type QueryResult = { columns: string[]; rows: unknown[][]; truncated: boolean; ms: number };
type Endpoint = { method: string; path: string; file: string; line: number; handler?: string | null; framework?: string };

export function DataPanel({ projectId, onOpen }: { projectId: string; onOpen: (path: string, line?: number) => void }) {
  const [tab, setTab] = useState<"db" | "api">("db");
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Data & APIs" />
      <div className="flex border-b border-line text-[11px]" role="tablist">
        {([["db", "Database", Database], ["api", "API explorer", Webhook]] as const).map(([k, l, I]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={clsx("-mb-px flex flex-1 items-center justify-center gap-1 border-b-2 py-1.5", tab === k ? "border-accent text-ink" : "border-transparent text-mute hover:text-ink")}><I className="h-3 w-3" />{l}</button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{tab === "db" ? <DbExplorer projectId={projectId} onOpen={onOpen} /> : <ApiExplorer projectId={projectId} onOpen={onOpen} />}</div>
    </div>
  );
}

function DbExplorer({ projectId, onOpen }: { projectId: string; onOpen: (path: string, line?: number) => void }) {
  const ov = useLoad(() => get<DbOverview>(`/projects/${projectId}/database`), [projectId]);
  const [file, setFile] = useState<string | null>(null);
  const schema = useLoad(() => (file ? get<SqliteSchema>(`/projects/${projectId}/database/sqlite?path=${encodeURIComponent(file)}`) : Promise.resolve(null)), [projectId, file]);
  const [sql, setSql] = useState("");
  const [res, setRes] = useState<QueryResult | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(q = sql) {
    if (!file) return;
    setBusy(true);
    setQErr(null);
    try { setRes(await post<QueryResult>(`/projects/${projectId}/database/sqlite/query`, { path: file, sql: q })); }
    catch (e) { setQErr((e as Error).message); setRes(null); }
    finally { setBusy(false); }
  }

  const d = ov.data;
  return (
    <>
      <Err message={ov.error} />
      <Section title={`SQLite files (${d?.sqlite_files.length ?? 0})`}>
        {d?.sqlite_files.length ? (
          <select className="input !py-1 text-xs" value={file || ""} onChange={(e) => { setFile(e.target.value || null); setRes(null); }} aria-label="Database file">
            <option value="">Choose a database…</option>
            {d.sqlite_files.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        ) : <p className="text-[11px] text-mute">No .db / .sqlite files in this project. Models found in your code are listed below.</p>}
        <p className="mt-1 text-[10.5px] text-mute">Opened read-only from a copy: queries can&apos;t change your data.</p>
      </Section>
      {file && (
        <>
          <Err message={schema.error} />
          {schema.data && (
            <Section title="Tables">
              <ul className="space-y-1">
                {schema.data.tables.map((t) => (
                  <li key={t.name} className="rounded border border-line bg-bg p-1.5 text-[11px]">
                    <button className="flex w-full items-center gap-1 text-left font-medium hover:text-accent2" onClick={() => { const q = `SELECT * FROM "${t.name}" LIMIT 50`; setSql(q); run(q); }}>
                      <Table2 className="h-3 w-3" /> {t.name} <span className="ml-auto text-mute">{t.rows ?? "?"} rows</span>
                    </button>
                    <div className="mt-0.5 font-mono text-[10.5px] text-mute">{t.columns.map((c) => `${c.pk ? "🔑" : ""}${c.name}:${c.type || "any"}`).join("  ")}</div>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section title="Query">
            <textarea className="input min-h-[60px] font-mono text-xs" placeholder="SELECT * FROM users LIMIT 10" value={sql} onChange={(e) => setSql(e.target.value)}
              onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") run(); }} aria-label="SQL query" />
            <button className="btn-primary btn-sm mt-1 w-full" disabled={busy || !sql.trim()} onClick={() => run()}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />} Run (Ctrl+Enter)</button>
            {qErr && <p className="mt-1 text-[11px] text-bad">{qErr}</p>}
            {res && (
              <div className="mt-1.5 overflow-auto rounded border border-line">
                <table className="w-full text-left font-mono text-[10.5px]">
                  <thead className="bg-card2"><tr>{res.columns.map((c) => <th key={c} className="px-1.5 py-1">{c}</th>)}</tr></thead>
                  <tbody>{res.rows.map((r, i) => <tr key={i} className="border-t border-line">{r.map((v, j) => <td key={j} className="max-w-[160px] truncate px-1.5 py-0.5">{v === null ? <span className="text-mute">NULL</span> : String(v)}</td>)}</tr>)}</tbody>
                </table>
                <p className="px-1.5 py-1 text-[10px] text-mute">{res.rows.length} row(s){res.truncated ? " (first 200)" : ""} · {res.ms} ms</p>
              </div>
            )}
          </Section>
        </>
      )}
      <Section title={`Models in code (${d?.models.length ?? 0})`}>
        {d?.models.length ? (
          <>
            <ul className="mb-2 space-y-0.5 text-[11px]">
              {d.models.map((m) => <li key={m.file + m.name}><button className="hover:underline" onClick={() => onOpen(m.file, m.line)}><b>{m.name}</b> <span className="text-mute">({m.orm}) {m.fields.length} fields · {m.file}:{m.line}</span></button></li>)}
            </ul>
            {d.er_diagram && <Mermaid code={d.er_diagram} className="rounded border border-line bg-bg p-1" />}
          </>
        ) : <Empty>No SQLAlchemy, Django, Prisma or SQL models detected.</Empty>}
        {d?.migrations.length ? <p className="mt-1 text-[10.5px] text-mute">{d.migrations.length} migration file(s) found.</p> : null}
        {d?.connection_hints.length ? <p className="mt-1 text-[10.5px] text-mute">Connection strings referenced in {d.connection_hints.map((c) => `${c.path} (${c.kind})`).join(", ")}. Keep real URLs in Environment, not in code.</p> : null}
      </Section>
    </>
  );
}

function ApiExplorer({ projectId, onOpen }: { projectId: string; onOpen: (path: string, line?: number) => void }) {
  const eps = useLoad(() => get<{ endpoints: Endpoint[] }>(`/projects/${projectId}/endpoints`), [projectId]);
  const preview = useLoad(() => get<RuntimeStatus>(`/projects/${projectId}/runtime/preview`), [projectId]);
  const [sel, setSel] = useState<Endpoint | null>(null);
  const [method, setMethod] = useState("GET");
  const [path, setPath] = useState("/");
  const [body, setBody] = useState("");
  const [resp, setResp] = useState<{ status: number; ms: number; type: string; text: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = preview.data?.job?.status === "online" ? preview.data.job.url : null;

  async function send() {
    if (!base) return;
    setBusy(true);
    setErr(null);
    const t0 = performance.now();
    try {
      const r = await fetch(base.replace(/\/$/, "") + (path.startsWith("/") ? path : "/" + path), {
        method, headers: body && method !== "GET" ? { "Content-Type": "application/json" } : undefined, body: body && method !== "GET" && method !== "HEAD" ? body : undefined, credentials: "omit",
      });
      const text = await r.text();
      let pretty = text;
      try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch { /* not JSON */ }
      setResp({ status: r.status, ms: Math.round(performance.now() - t0), type: r.headers.get("content-type") || "", text: pretty.slice(0, 50000) });
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <>
      <Err message={eps.error} />
      <Section title={`Routes found in code (${eps.data?.endpoints.length ?? 0})`}>
        <ul className="max-h-56 space-y-0.5 overflow-y-auto">
          {eps.data?.endpoints.map((e, i) => (
            <li key={i} className={clsx("flex items-center gap-1 rounded px-1 py-0.5 text-[11px] hover:bg-card2", sel === e && "bg-card2")}>
              <button className="flex min-w-0 flex-1 items-center gap-1 text-left" onClick={() => { setSel(e); setMethod(e.method === "ANY" ? "GET" : e.method); setPath(e.path.replace(/[{<:](\w+)[}>]?/g, "1")); }}>
                <span className={clsx("w-12 shrink-0 font-mono font-semibold", e.method === "GET" ? "text-ok" : e.method === "DELETE" ? "text-bad" : "text-warn")}>{e.method}</span>
                <span className="truncate font-mono">{e.path}</span>
              </button>
              <button className="shrink-0 text-[10px] text-mute hover:text-ink" onClick={() => onOpen(e.file, e.line)}>{e.file.split("/").pop()}:{e.line}</button>
            </li>
          ))}
          {eps.data && eps.data.endpoints.length === 0 && <Empty>No FastAPI, Flask, Django, Express or Next.js routes detected.</Empty>}
        </ul>
      </Section>
      <Section title="Send a request">
        {!base ? (
          <p className="text-[11px] text-mute">Start the dev server from the Preview panel to call your API here. Requests go to your running app in its sandbox, never to Hive Code.</p>
        ) : (
          <>
            <div className="flex gap-1">
              <select className="input !w-20 !py-1 font-mono text-xs" value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Method">
                {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => <option key={m}>{m}</option>)}
              </select>
              <input className="input !py-1 font-mono text-xs" value={path} onChange={(e) => setPath(e.target.value)} aria-label="Path" />
              <button className="btn-primary btn-sm" disabled={busy} onClick={send} aria-label="Send request">{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}</button>
            </div>
            {method !== "GET" && <textarea className="input mt-1 min-h-[60px] font-mono text-xs" placeholder='{"title": "Buy milk"}' value={body} onChange={(e) => setBody(e.target.value)} aria-label="JSON body" />}
            {err && <p className="mt-1 text-[11px] text-bad">{err}</p>}
            {resp && (
              <div className="mt-1.5">
                <p className="text-[11px]"><span className={clsx("font-semibold", resp.status < 300 ? "text-ok" : resp.status < 500 ? "text-warn" : "text-bad")}>{resp.status}</span> <span className="text-mute">· {resp.ms} ms · {resp.type}</span></p>
                <pre className="mt-0.5 max-h-60 overflow-auto whitespace-pre-wrap rounded border border-line bg-bg p-1.5 font-mono text-[10.5px]">{resp.text || "(empty body)"}</pre>
              </div>
            )}
          </>
        )}
      </Section>
    </>
  );
}
