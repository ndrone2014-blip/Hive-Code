"use client";

import { useCallback, useEffect, useState } from "react";
import clsx from "clsx";
import { ArrowDown, ArrowUp, CheckCircle2, ExternalLink, KeyRound, ListRestart, Power, Trash2, TriangleAlert, Zap } from "lucide-react";
import { del, get, post, put } from "@/lib/api";
import type { ProviderInfo } from "@/lib/types";
import { PageHeader } from "@/components/AppShell";
import { ErrorBox, NoticeBox, PageLoader, Spinner, useDialogs } from "@/components/ui";
import { ago, FAILURE_TEXT, PriceBadge } from "@/components/hub";

type Prefs = { order: string[]; disabled: string[]; models: Record<string, string>; effective_order: string[] };
type Health = { ok: boolean; message?: string; method?: string; models?: number; model?: string };
type Cred = { provider: string; hint: string; base_url: string | null };

export default function AIProvidersPage() {
  const { toast } = useDialogs();
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [creds, setCreds] = useState<Cred[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, Health | "running">>({});

  const load = useCallback(() => {
    Promise.all([
      get<{ providers: ProviderInfo[] }>("/ai/providers"),
      get<Prefs>("/ai/preferences"),
      get<Cred[]>("/ai/credentials"),
    ])
      .then(([p, pr, c]) => {
        setProviders(p.providers);
        setPrefs(pr);
        setCreds(c);
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => load(), [load]);

  async function savePrefs(next: Partial<Prefs>) {
    if (!prefs) return;
    const body = { order: next.order ?? prefs.effective_order, disabled: next.disabled ?? prefs.disabled, models: next.models ?? prefs.models };
    try {
      setPrefs(await put<Prefs>("/ai/preferences", body));
      load();
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  }

  function move(name: string, dir: -1 | 1) {
    if (!prefs) return;
    const order = [...prefs.effective_order];
    const i = order.indexOf(name);
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    savePrefs({ order });
  }

  async function test(name: string) {
    setTests((t) => ({ ...t, [name]: "running" }));
    try {
      const r = await post<Health>(`/ai/providers/${name}/test`);
      setTests((t) => ({ ...t, [name]: r }));
    } catch (e) {
      setTests((t) => ({ ...t, [name]: { ok: false, message: (e as Error).message } }));
    }
  }

  if (error) return <ErrorBox message={error} />;
  if (!providers || !prefs) return <PageLoader />;
  const ready = providers.filter((p) => p.configured);

  return (
    <div>
      <PageHeader
        title="AI Providers"
        subtitle="Choose which AI services Hive Code may use, in what order, and with which model. Automatic mode tries the first ready provider and falls back to the next if it is busy, rate limited or down."
        actions={
          <button className="btn-secondary btn-sm" onClick={() => savePrefs({ order: [], disabled: [], models: {} })}>
            <ListRestart className="h-3.5 w-3.5" /> Reset to defaults
          </button>
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Summary label="Ready to use" value={`${ready.length} of ${providers.length}`} hint={ready.map((p) => p.label).join(" → ") || "Add a key below"} />
        <Summary label="Your own keys" value={String(creds.length)} hint="Encrypted on the server. Never shown again, never sent to the browser or the AI." />
        <Summary label="Auto mode tries first" value={ready[0]?.label ?? "Nothing yet"} hint={ready[0] ? `Model ${ready[0].model}` : "Free options: Gemini, Groq, OpenRouter"} />
      </div>

      {ready.length === 0 && (
        <NoticeBox tone="warn" className="mb-4">
          No provider is ready yet. Gemini, Groq and OpenRouter all have free API keys: open one below, press <b>Get a key</b>, then paste it in.
        </NoticeBox>
      )}

      <ol className="space-y-2.5">
        {providers.map((p, i) => {
          const info = p.info!;
          const cred = creds.find((c) => c.provider === p.name);
          const t = tests[p.name];
          const off = p.user_disabled || p.admin_disabled;
          return (
            <li key={p.name} className={clsx("card overflow-hidden", off && "opacity-70")}>
              <div className="flex flex-wrap items-center gap-3 p-4">
                <div className="flex flex-col">
                  <button className="icon-btn !h-5" aria-label={`Move ${p.label} up`} disabled={i === 0} onClick={() => move(p.name, -1)}>
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button className="icon-btn !h-5" aria-label={`Move ${p.label} down`} disabled={i === providers.length - 1} onClick={() => move(p.name, 1)}>
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
                <span className="hex flex h-8 w-8 shrink-0 items-center justify-center bg-bg2 font-mono text-xs text-accent2">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[14px] font-medium">
                    {p.label}
                    <PriceBadge kind={info.free_kind} />
                    {p.admin_disabled ? (
                      <span className="chip">turned off by admin</span>
                    ) : p.user_disabled ? (
                      <span className="chip">off</span>
                    ) : p.configured ? (
                      <span className="chip !text-ok">
                        <CheckCircle2 className="h-3 w-3" /> {p.source === "user" ? "your key" : "site key"}
                      </span>
                    ) : (
                      <span className="chip">needs a key</span>
                    )}
                    {p.recent_failure && (
                      <span className="chip !text-warn" title={p.recent_failure.message}>
                        <TriangleAlert className="h-3 w-3" /> {FAILURE_TEXT[p.recent_failure.kind] ?? "Failed"} {ago(p.recent_failure.seconds_ago)}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-mute">
                    Model <span className="font-mono text-ink/80">{p.model}</span>
                    {p.fast_model && <> · fast <span className="font-mono">{p.fast_model}</span></>}
                    {cred && <> · key {cred.hint || "saved"}</>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(p.configured || p.has_own_key) && (
                    <button className="btn-ghost btn-sm" onClick={() => test(p.name)} disabled={t === "running"}>
                      {t === "running" ? <Spinner /> : <Zap className="h-3.5 w-3.5" />} Test
                    </button>
                  )}
                  <button
                    className="btn-ghost btn-sm"
                    aria-label={p.user_disabled ? `Turn ${p.label} on` : `Turn ${p.label} off`}
                    onClick={() => savePrefs({ disabled: p.user_disabled ? prefs.disabled.filter((n) => n !== p.name) : [...prefs.disabled, p.name] })}
                  >
                    <Power className="h-3.5 w-3.5" /> {p.user_disabled ? "Turn on" : "Turn off"}
                  </button>
                  <button className="btn-secondary btn-sm" onClick={() => setOpen(open === p.name ? null : p.name)}>
                    <KeyRound className="h-3.5 w-3.5" /> {open === p.name ? "Close" : "Manage"}
                  </button>
                </div>
              </div>
              {t && t !== "running" && (
                <div className={clsx("border-t border-line px-4 py-2 text-xs", t.ok ? "text-ok" : "text-[#f08a82]")}>
                  {t.ok
                    ? `Working. ${t.method === "models" ? `The key can see ${t.models ?? "its"} models.` : "A one-token test reply came back."}`
                    : `Test failed: ${t.message}`}
                </div>
              )}
              {open === p.name && (
                <Manage p={p} cred={cred} prefs={prefs} onSaved={load} onPrefs={savePrefs} />
              )}
            </li>
          );
        })}
      </ol>
      <p className="mt-6 text-xs leading-relaxed text-faint">
        Free-tier details are from each provider&apos;s own documentation, checked {providers[0]?.info?.verified}. Providers change their limits; follow the source link
        on each card to confirm. Hive Code can&apos;t see how much quota your key has left, because the providers don&apos;t publish that: it only shows when a
        provider recently refused a request.
      </p>
    </div>
  );
}

function Summary({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-mute">{label}</div>
      <div className="mt-1 text-lg font-semibold">{value}</div>
      <div className="mt-0.5 truncate text-xs text-faint" title={hint}>{hint}</div>
    </div>
  );
}

function Manage({ p, cred, prefs, onSaved, onPrefs }: { p: ProviderInfo; cred?: Cred; prefs: Prefs; onSaved: () => void; onPrefs: (n: Partial<Prefs>) => void }) {
  const { toast, confirm } = useDialogs();
  const info = p.info!;
  const [key, setKey] = useState("");
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<{ models: string[]; source: string; note?: string } | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [model, setModel] = useState(prefs.models[p.name] ?? "");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, string | null> = { provider: p.name, api_key: key };
      if (p.name === "ollama") body.base_url = extra;
      if (p.name === "cloudflare") body.account_id = extra;
      const r = await post<{ health: Health }>("/ai/credentials", body);
      setKey("");
      onSaved();
      toast(r.health.ok ? "Key saved and working" : `Key saved, but the test failed: ${r.health.message || "unknown error"}`, r.health.ok ? "ok" : "bad");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function discover() {
    setLoadingModels(true);
    setError(null);
    try {
      setModels(await get(`/ai/providers/${p.name}/models`));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingModels(false);
    }
  }

  return (
    <div className="grid gap-5 border-t border-line bg-bg2/60 p-4 lg:grid-cols-2">
      <div className="space-y-3">
        <p className="text-[13px] leading-relaxed text-mute">{info.free_note}</p>
        <div className="flex flex-wrap gap-1.5">
          <a className="btn-secondary btn-sm" href={info.keys_url} target="_blank" rel="noopener noreferrer">Get a key <ExternalLink className="h-3 w-3" /></a>
          <a className="btn-ghost btn-sm" href={info.docs_url} target="_blank" rel="noopener noreferrer">Docs <ExternalLink className="h-3 w-3" /></a>
          <a className="btn-ghost btn-sm" href={info.source_url} target="_blank" rel="noopener noreferrer">Pricing source <ExternalLink className="h-3 w-3" /></a>
        </div>
        <div className="flex flex-wrap gap-1">
          {info.capabilities.map((c) => <span key={c} className="chip">{c}</span>)}
        </div>
        <form className="space-y-2" onSubmit={save}>
          {p.name === "ollama" && (
            <input className="input" placeholder="https://your-ollama-host/v1" value={extra} onChange={(e) => setExtra(e.target.value)} aria-label="Ollama URL" />
          )}
          {p.name === "cloudflare" && (
            <input className="input font-mono" placeholder="Cloudflare account ID" value={extra} onChange={(e) => setExtra(e.target.value)} aria-label="Cloudflare account ID" />
          )}
          <div className="flex gap-2">
            <input
              className="input font-mono"
              type="password"
              autoComplete="off"
              placeholder={p.name === "ollama" ? "API key (optional)" : info.key_hint || "Paste your API key"}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              aria-label={`${p.label} API key`}
            />
            <button className="btn-primary shrink-0" disabled={busy || (!key && p.name !== "ollama")}>{busy && <Spinner />} {cred ? "Replace" : "Save"} &amp; test</button>
          </div>
          {cred && (
            <button
              type="button"
              className="btn-danger btn-sm"
              onClick={async () => {
                if (!(await confirm({ title: `Remove your ${p.label} key?`, message: "It is deleted from Hive Code. You can add it again any time.", confirmLabel: "Remove", danger: true }))) return;
                await del(`/ai/credentials/${p.name}`);
                onSaved();
                toast("Key removed");
              }}
            >
              <Trash2 className="h-3.5 w-3.5" /> Remove my key
            </button>
          )}
        </form>
      </div>
      <div className="space-y-2">
        <div className="label !mb-0">Preferred model</div>
        <div className="flex gap-2">
          <input
            className="input font-mono"
            list={`models-${p.name}`}
            placeholder={`Default: ${p.model}`}
            value={model}
            onChange={(e) => setModel(e.target.value)}
            aria-label={`${p.label} preferred model`}
          />
          <datalist id={`models-${p.name}`}>{models?.models.map((m) => <option key={m} value={m} />)}</datalist>
          <button className="btn-secondary shrink-0" onClick={() => onPrefs({ models: { ...prefs.models, [p.name]: model } })}>Use</button>
        </div>
        {(p.allowed_models?.length ?? 0) > 0 && <p className="text-xs text-warn">The site admin limits this provider to: {p.allowed_models!.join(", ")}</p>}
        {(p.configured || p.has_own_key) && (
          <button className="btn-ghost btn-sm" onClick={discover} disabled={loadingModels}>
            {loadingModels && <Spinner />} {info.models_endpoint ? "Load the models my key can use" : "Show suggested models"}
          </button>
        )}
        {models && (
          <div className="max-h-48 overflow-auto rounded-md border border-line bg-bg p-2 font-mono text-[11.5px] leading-5 text-mute">
            {models.note && <p className="mb-1 font-sans text-xs">{models.note}</p>}
            {models.models.map((m) => (
              <button key={m} className="block w-full truncate rounded px-1 text-left hover:bg-card2 hover:text-ink" onClick={() => setModel(m)}>{m}</button>
            ))}
            {models.models.length === 0 && "No models returned."}
          </div>
        )}
        <ErrorBox message={error} />
      </div>
    </div>
  );
}
