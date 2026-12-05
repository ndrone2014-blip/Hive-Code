"use client";

import { useState } from "react";
import clsx from "clsx";
import { CheckCircle2, CircleAlert, Copy, ExternalLink, Globe, Loader2, Rocket, RotateCcw, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { del, get, patch, post } from "@/lib/api";
import type { ProjectRole, ProjectSettings } from "@/lib/types";
import { useDialogs } from "@/components/ui";
import { Empty, Err, PanelHeader, Section, bytes, timeAgo, useLoad } from "./common";

type Dep = { id: string; version: number; status: "building" | "ready" | "failed"; file_count: number; size_bytes: number; build_ms: number; created_at: string; active: boolean; log?: string };
type Domain = {
  id: string; hostname: string; status: "pending" | "verified" | "failed"; txt_ok: boolean; routing_ok: boolean; last_error: string | null;
  last_checked_at: string | null; verified_at: string | null; url: string | null;
  instructions: { txt: { type: string; name: string; value: string }; routing: { type: string; name: string; value: string }; notes: string };
};
type DeployInfo = {
  site: { slug: string; path_url: string; host_url?: string; live: boolean; active_version: number | null; output_dir: string } | null;
  deployments: Dep[];
  domains: Domain[];
  config: { build_command: string; output_dir: string; detected_output_dir: string | null; detect_error: string | null };
  platform: { host_routing: boolean; custom_domains: boolean; builds: boolean; max_mb: number };
  can_deploy: boolean;
};

function CopyBtn({ text }: { text: string }) {
  const { toast } = useDialogs();
  return <button className="icon-btn !h-5 !w-5" aria-label="Copy" title="Copy" onClick={() => { navigator.clipboard.writeText(text); toast("Copied", "info"); }}><Copy className="h-3 w-3" /></button>;
}

export function DeployPanel({ projectId, role, settings, onSettings }: { projectId: string; role: ProjectRole; settings: ProjectSettings; onSettings: (s: ProjectSettings) => void }) {
  const { toast, confirm, prompt } = useDialogs();
  const info = useLoad(() => get<DeployInfo>(`/projects/${projectId}/deploy`), [projectId]);
  const [busy, setBusy] = useState<string | null>(null);
  const [logFor, setLogFor] = useState<Dep | null>(null);
  const [build, setBuild] = useState({ cmd: settings.build_command || "", out: settings.output_dir || "" });
  const d = info.data;
  const owner = role === "owner";

  async function deploy() {
    const where = d?.site ? d.site.path_url : "a new public URL";
    if (!(await confirm({ title: "Publish to production?", message: `This builds and publishes the current files to ${where}. Anyone with the link can see it. You can roll back at any time.`, confirmLabel: "Deploy" }))) return;
    setBusy("deploy");
    try {
      const r = await post<{ deployment: Dep } & DeployInfo>(`/projects/${projectId}/deploy`, { confirm: true });
      info.setData((x) => (x ? { ...x, ...r } : x));
      if (r.deployment.status === "ready") toast(`Deployed v${r.deployment.version} ✓`);
      else { toast("Deployment failed. Open its log for details.", "bad"); setLogFor(r.deployment); }
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setBusy(null);
    }
  }

  async function openLog(dep: Dep) {
    try { setLogFor(await get<Dep>(`/projects/${projectId}/deployments/${dep.id}`)); } catch (e) { toast((e as Error).message, "bad"); }
  }

  async function saveBuild() {
    try {
      const p = await patch<{ settings: ProjectSettings }>(`/projects/${projectId}`, { settings: { ...settings, build_command: build.cmd.trim(), output_dir: build.out.trim() } });
      onSettings(p.settings);
      toast("Build settings saved");
      info.reload();
    } catch (e) { toast((e as Error).message, "bad"); }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Deploy" onRefresh={info.reload} loading={info.loading} />
      <Err message={info.error} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section title="Production">
          {d?.site?.live ? (
            <div className="space-y-1 text-xs">
              <div className="flex items-center gap-1.5 text-ok"><CheckCircle2 className="h-3.5 w-3.5" /> Live · v{d.site.active_version}</div>
              {[d.site.host_url, d.site.path_url].filter(Boolean).map((u) => (
                <div key={u} className="flex items-center gap-1"><a className="min-w-0 flex-1 truncate font-mono text-[11px] text-accent2 hover:underline" href={u} target="_blank" rel="noreferrer">{u}</a><CopyBtn text={u!} /><a className="icon-btn !h-5 !w-5" href={u} target="_blank" rel="noreferrer" aria-label="Open site"><ExternalLink className="h-3 w-3" /></a></div>
              ))}
              {d.domains.filter((x) => x.status === "verified").map((x) => <div key={x.id} className="flex items-center gap-1"><a className="font-mono text-[11px] text-accent2 hover:underline" href={x.url!} target="_blank" rel="noreferrer">{x.url}</a></div>)}
            </div>
          ) : <p className="text-xs text-mute">{d?.site ? "Not published right now." : "This project hasn't been deployed yet."}</p>}
          {owner ? (
            <button className="btn-primary btn-sm mt-2 w-full" onClick={deploy} disabled={!!busy || !!d?.config.detect_error && !d?.config.build_command}>
              {busy === "deploy" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Rocket className="h-3.5 w-3.5" />} {busy === "deploy" ? (d?.config.build_command ? "Building…" : "Publishing…") : d?.site?.live ? "Redeploy" : "Deploy"}
            </button>
          ) : <p className="mt-2 text-[11px] text-mute">Only the project owner can deploy.</p>}
          {d?.config.detect_error && !d.config.build_command && <p className="mt-1 text-[11px] text-warn">{d.config.detect_error}</p>}
          {d && !d.config.detect_error && <p className="mt-1 text-[10.5px] text-mute">Publishes {d.config.build_command ? "the build output" : "the files"} in <span className="font-mono">{d.config.detected_output_dir}</span> as a static site (max {d.platform.max_mb} MB).</p>}
          {owner && d?.site?.live && (
            <button className="btn-ghost btn-sm mt-1 !px-1 text-[11px]" onClick={async () => {
              if (await confirm({ title: "Take the site offline?", message: "The site URL will show “not published” until you deploy again.", confirmLabel: "Unpublish", danger: true })) {
                try { const r = await post<DeployInfo>(`/projects/${projectId}/deploy/unpublish`, { confirm: true }); info.setData((x) => (x ? { ...x, ...r } : x)); } catch (e) { toast((e as Error).message, "bad"); }
              }
            }}>Unpublish</button>
          )}
        </Section>

        {owner && (
          <Section title="Build">
            <label className="text-[11px] text-mute" htmlFor="build-cmd">Build command (runs in an isolated container)</label>
            <input id="build-cmd" className="input !py-1 font-mono text-xs" placeholder="empty = publish files as they are" value={build.cmd} onChange={(e) => setBuild({ ...build, cmd: e.target.value })} />
            <label className="mt-1 block text-[11px] text-mute" htmlFor="build-out">Output folder</label>
            <input id="build-out" className="input !py-1 font-mono text-xs" placeholder={d?.config.detected_output_dir || "dist"} value={build.out} onChange={(e) => setBuild({ ...build, out: e.target.value })} />
            <button className="btn-secondary btn-sm mt-1.5 w-full" onClick={saveBuild}>Save build settings</button>
            {d && build.cmd && !d.platform.builds && <p className="mt-1 text-[11px] text-warn">Builds need the sandbox runner, which this server doesn&apos;t have. Static files can still be published without a build.</p>}
          </Section>
        )}

        <Section title="History">
          {d?.deployments.length ? (
            <ul className="space-y-0.5">
              {d.deployments.map((x) => (
                <li key={x.id} className="group flex items-center gap-1.5 rounded px-1 py-1 text-xs hover:bg-card2">
                  {x.status === "ready" ? <CheckCircle2 className="h-3.5 w-3.5 text-ok" /> : x.status === "failed" ? <XCircle className="h-3.5 w-3.5 text-bad" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <button className="min-w-0 flex-1 text-left" onClick={() => openLog(x)} title="Show the deployment log">
                    <span className="font-medium">v{x.version}</span> {x.active && <span className="chip !py-0 text-ok">live</span>}
                    <span className="block text-[10.5px] text-mute">{timeAgo(x.created_at)} · {x.file_count} files · {bytes(x.size_bytes)} · {(x.build_ms / 1000).toFixed(1)}s</span>
                  </button>
                  {owner && x.status === "ready" && !x.active && (
                    <button className="btn-ghost btn-sm !px-1 text-[11px] opacity-0 group-hover:opacity-100" title={`Make v${x.version} live again`} onClick={async () => {
                      if (await confirm({ title: `Roll back to v${x.version}?`, message: "The live site will switch to this version immediately.", confirmLabel: "Roll back" })) {
                        try { const r = await post<DeployInfo>(`/projects/${projectId}/deployments/${x.id}/promote`, { confirm: true }); info.setData((y) => (y ? { ...y, ...r } : y)); toast(`v${x.version} is live`); } catch (e) { toast((e as Error).message, "bad"); }
                      }
                    }}><RotateCcw className="h-3 w-3" /> Roll back</button>
                  )}
                </li>
              ))}
            </ul>
          ) : <Empty>No deployments yet.</Empty>}
          {logFor && (
            <div className="mt-2">
              <div className="flex items-center justify-between text-[11px] text-mute"><span>Log · v{logFor.version}</span><button className="hover:text-ink" onClick={() => setLogFor(null)}>Close</button></div>
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded border border-line bg-bg p-1.5 font-mono text-[10.5px]">{logFor.log || "(empty)"}</pre>
            </div>
          )}
        </Section>

        <Section title="Custom domains">
          {!d?.platform.custom_domains ? (
            <p className="text-[11px] text-mute">Custom domains aren&apos;t enabled on this server (the admin needs to set CUSTOM_DOMAIN_TARGET and an HTTPS proxy, see the deployment guide). Your site is still reachable at its Hive Code URL.</p>
          ) : (
            <>
              {d.domains.map((x) => (
                <div key={x.id} className="mb-2 rounded border border-line bg-bg p-1.5 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <Globe className="h-3.5 w-3.5 text-mute" /><span className="font-mono text-xs">{x.hostname}</span>
                    <span className={clsx("ml-auto chip !py-0", x.status === "verified" ? "text-ok" : "text-warn")}>{x.status === "verified" ? "connected" : "not verified"}</span>
                  </div>
                  {x.status !== "verified" && (
                    <div className="mt-1.5 space-y-1">
                      <p className="text-mute">Add these DNS records at your domain provider, then press Verify:</p>
                      {[x.instructions.txt, x.instructions.routing].map((r, i) => (
                        <div key={i} className="rounded border border-line p-1">
                          <div className="flex items-center gap-1">{(i === 0 ? x.txt_ok : x.routing_ok) ? <CheckCircle2 className="h-3 w-3 text-ok" /> : <CircleAlert className="h-3 w-3 text-warn" />}<b>{r.type}</b></div>
                          <div className="flex items-center gap-1 font-mono"><span className="text-mute">name</span> <span className="min-w-0 flex-1 truncate">{r.name}</span><CopyBtn text={r.name} /></div>
                          <div className="flex items-center gap-1 font-mono"><span className="text-mute">value</span> <span className="min-w-0 flex-1 truncate">{r.value}</span><CopyBtn text={r.value} /></div>
                        </div>
                      ))}
                      <p className="text-mute">{x.instructions.notes}</p>
                      {x.last_error && <p className="text-warn">{x.last_error}</p>}
                    </div>
                  )}
                  {x.status === "verified" && <p className="mt-1 text-mute"><ShieldCheck className="mr-0.5 inline h-3 w-3 text-ok" />DNS verified {timeAgo(x.verified_at)}. HTTPS is issued automatically on the first visit.</p>}
                  {owner && (
                    <div className="mt-1 flex gap-2">
                      <button className="text-accent2 hover:underline" onClick={async () => {
                        try { const r = await post<Domain>(`/projects/${projectId}/domains/${x.id}/verify`); info.reload(); toast(r.status === "verified" ? `${r.hostname} is connected ✓` : "Not verified yet. DNS can take a while to update.", r.status === "verified" ? "ok" : "info"); } catch (e) { toast((e as Error).message, "bad"); }
                      }}>Verify</button>
                      <button className="ml-auto text-mute hover:text-bad" onClick={async () => {
                        if (await confirm({ title: `Remove ${x.hostname}?`, message: "The site will stop being served on this domain.", confirmLabel: "Remove", danger: true })) { await del(`/projects/${projectId}/domains/${x.id}`).catch((e) => toast((e as Error).message, "bad")); info.reload(); }
                      }}><Trash2 className="inline h-3 w-3" /> Remove</button>
                    </div>
                  )}
                </div>
              ))}
              {owner && (
                <button className="btn-secondary btn-sm w-full" onClick={async () => {
                  const host = await prompt({ title: "Add a custom domain", label: "Domain (you must own it)", placeholder: "www.example.com" });
                  if (!host) return;
                  try { await post(`/projects/${projectId}/domains`, { hostname: host, confirm: true }); info.reload(); } catch (e) { toast((e as Error).message, "bad"); }
                }}><Globe className="h-3.5 w-3.5" /> Add domain</button>
              )}
            </>
          )}
        </Section>
      </div>
    </div>
  );
}
