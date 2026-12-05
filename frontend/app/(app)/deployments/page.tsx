"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ExternalLink, Globe, Rocket } from "lucide-react";
import { get } from "@/lib/api";
import { bytes, timeAgo } from "@/lib/format";
import { PageHeader } from "@/components/AppShell";
import { EmptyState, ErrorBox, PageLoader } from "@/components/ui";

type Dep = { id: string; version: number; status: string; file_count: number; size_bytes: number; build_ms: number | null; created_at: string; active: boolean };
type Site = {
  project_id: string; project: string; slug: string; path_url: string; host_url?: string; live: boolean;
  recent: Dep[]; domains: { hostname: string; status: string }[];
};

const DOMAIN_STYLE: Record<string, string> = { verified: "!text-ok", pending: "!text-warn", failed: "!text-bad" };

export default function DeploymentsPage() {
  const [sites, setSites] = useState<Site[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { get<{ sites: Site[] }>("/deployments").then((r) => setSites(r.sites)).catch((e) => setError(e.message)); }, []);
  if (!sites && !error) return <PageLoader />;
  return (
    <div>
      <PageHeader title="Deployments" subtitle="Every site you've published, its live version and custom domains. Deploy, roll back and add domains from a project's Deploy panel." />
      <ErrorBox message={error} />
      <p className="mb-5 text-xs text-mute">
        Sites are static files served by this Hive server in a locked-down sandbox (no access to your account or the platform&apos;s keys).
        Hosting is free on your own server; hosting providers may charge for bandwidth beyond their free tiers.
      </p>
      {sites?.length === 0 ? (
        <EmptyState icon={Rocket} title="Nothing deployed yet" text="Open a project with an index.html (or a build step) and press Deploy in the Deploy panel." />
      ) : (
        <div className="space-y-4">
          {sites?.map((s) => {
            const live = s.recent.find((d) => d.active);
            return (
              <section key={s.slug} className="card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={clsx("h-2.5 w-2.5 rounded-full", s.live ? "bg-ok" : "bg-mute")} aria-hidden />
                  <h2 className="font-medium">{s.project}</h2>
                  <span className="chip">{s.live ? `live · v${live?.version ?? "?"}` : "not published"}</span>
                  <div className="ml-auto flex gap-2">
                    {s.live && <a className="btn-secondary btn-sm" href={s.host_url || s.path_url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-3.5 w-3.5" /> Open site</a>}
                    <Link className="btn-primary btn-sm" href={`/workspace/${s.project_id}`}><Rocket className="h-3.5 w-3.5" /> Manage</Link>
                  </div>
                </div>
                <div className="mt-2 space-y-0.5 font-mono text-xs text-mute">
                  <div>{s.path_url}</div>
                  {s.host_url && <div>{s.host_url}</div>}
                </div>
                {s.domains.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {s.domains.map((d) => <span key={d.hostname} className={clsx("chip", DOMAIN_STYLE[d.status])}><Globe className="h-3 w-3" /> {d.hostname} · {d.status === "verified" ? "verified" : d.status === "pending" ? "waiting for DNS" : "DNS check failed"}</span>)}
                  </div>
                )}
                {s.recent.length > 0 && (
                  <table className="mt-3 w-full text-xs">
                    <thead className="text-left text-mute"><tr><th className="py-1 font-medium">Version</th><th className="font-medium">Status</th><th className="font-medium">Files</th><th className="font-medium">Build</th><th className="font-medium">When</th></tr></thead>
                    <tbody>
                      {s.recent.map((d) => (
                        <tr key={d.id} className="border-t border-line">
                          <td className="py-1.5">v{d.version} {d.active && <span className="chip !py-0 !text-ok">live</span>}</td>
                          <td className={clsx(d.status === "ready" ? "text-ok" : d.status === "failed" ? "text-bad" : "text-mute")}>{d.status}</td>
                          <td>{d.file_count} · {bytes(d.size_bytes)}</td>
                          <td>{d.build_ms ? `${(d.build_ms / 1000).toFixed(1)}s` : "none"}</td>
                          <td className="text-mute">{timeAgo(d.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
