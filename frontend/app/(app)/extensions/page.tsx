"use client";

import { useEffect, useState } from "react";
import { Blocks, Lock, ShieldCheck } from "lucide-react";
import { get, put } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/AppShell";
import { ErrorBox, PageLoader, useDialogs } from "@/components/ui";

type Ext = { id: string; name: string; version: string; category: string; description: string; permissions: string[]; required: boolean; enabled: boolean; publisher: string };

export default function ExtensionsPage() {
  const { refresh } = useAuth();
  const { toast } = useDialogs();
  const [list, setList] = useState<Ext[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { get<{ extensions: Ext[] }>("/extensions").then((r) => setList(r.extensions)).catch((e) => setError(e.message)); }, []);
  if (!list && !error) return <PageLoader />;
  const cats = [...new Set((list || []).map((e) => e.category))];
  return (
    <div>
      <PageHeader title="Extensions" subtitle="Turn built-in features on or off. Your choices follow your account to every device." />
      <div className="mb-6 flex items-start gap-3 rounded-xl border border-line bg-card/60 p-4 text-sm">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-ok" />
        <p className="text-mute">
          Every extension here is part of Hive Code itself and reviewed with it. Hive never downloads or runs third-party extension code,
          so nothing here can read your files or keys beyond what its listed permissions say.
        </p>
      </div>
      <ErrorBox message={error} />
      {cats.map((c) => (
        <section key={c} className="mb-6">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-mute">{c}</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {list!.filter((e) => e.category === c).map((e) => (
              <div key={e.id} className="card flex gap-3 p-4">
                <Blocks className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="font-medium">{e.name}</h3>
                    <span className="text-[11px] text-mute">v{e.version}</span>
                  </div>
                  <p className="mt-0.5 text-sm text-mute">{e.description}</p>
                  <p className="mt-1 text-[11px] text-mute">
                    {e.publisher} · {e.permissions.length ? `Permissions: ${e.permissions.join("; ")}` : "No special permissions"}
                  </p>
                </div>
                {e.required ? (
                  <span className="chip h-fit" title="Core feature"><Lock className="h-3 w-3" /> Always on</span>
                ) : (
                  <label className="relative inline-flex h-fit cursor-pointer items-center">
                    <input type="checkbox" className="peer sr-only" checked={e.enabled} aria-label={`${e.name} enabled`} onChange={async (ev) => {
                      const enabled = ev.target.checked;
                      setList((l) => l!.map((x) => (x.id === e.id ? { ...x, enabled } : x)));
                      try { await put(`/extensions/${e.id}`, { enabled }); refresh(); toast(`${e.name} ${enabled ? "enabled" : "disabled"}`); }
                      catch (err) { setList((l) => l!.map((x) => (x.id === e.id ? { ...x, enabled: !enabled } : x))); toast((err as Error).message, "bad"); }
                    }} />
                    <span className="h-5 w-9 rounded-full bg-line transition peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent" />
                    <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition peer-checked:translate-x-4" />
                  </label>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
