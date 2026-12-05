"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import {
  Archive, ArchiveRestore, Copy, Download, Folder, FolderKanban, GitBranch, MoreHorizontal, Pencil, Plus, Search, Share2, Star, Tag, Trash2, Users,
} from "lucide-react";
import { del, get, patch, post } from "@/lib/api";
import { bytes, LANGUAGE_LABEL, timeAgo } from "@/lib/format";
import type { Project } from "@/lib/types";
import { PageHeader } from "@/components/AppShell";
import { NewProjectDialog } from "@/components/NewProjectDialog";
import { ShareDialog } from "@/components/ShareDialog";
import { EmptyState, ErrorBox, Modal, PageLoader, Spinner, useDialogs } from "@/components/ui";

type Scope = "all" | "mine" | "shared";
type Sort = "updated" | "opened" | "created" | "name" | "size";

export default function ProjectsPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [meta, setMeta] = useState<{ folders: string[]; tags: string[] }>({ folders: [], tags: [] });
  const [archived, setArchived] = useState(false);
  const [scope, setScope] = useState<Scope>("all");
  const [sort, setSort] = useState<Sort>("updated");
  const [folder, setFolder] = useState<string | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [favOnly, setFavOnly] = useState(false);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [share, setShare] = useState<Project | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const { confirm, prompt, toast } = useDialogs();

  const load = useCallback(() => {
    const params = new URLSearchParams({ archived: String(archived), scope, sort });
    if (q) params.set("q", q);
    if (folder !== null) params.set("folder", folder);
    if (tag) params.set("tag", tag);
    if (favOnly) params.set("favorite", "true");
    get<Project[]>(`/projects?${params}`).then((p) => { setProjects(p); setError(null); }).catch((e) => setError(e.message));
    get<{ folders: string[]; tags: string[] }>("/projects/meta/folders").then(setMeta).catch(() => undefined);
  }, [archived, scope, sort, q, folder, tag, favOnly]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menu]);

  async function act(fn: () => Promise<unknown>, ok: string) {
    setMenu(null);
    try {
      await fn();
      toast(ok);
      load();
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  }

  const item = "flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-card2";

  return (
    <div>
      <PageHeader
        title="My Projects"
        subtitle="Create, organise, share and open your projects."
        actions={<>
          <button className="btn-secondary" onClick={() => setImportOpen(true)}><GitBranch className="h-4 w-4" /> Import from Git</button>
          <button className="btn-primary" onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" /> New project</button>
        </>}
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-mute" />
          <input className="input pl-9" placeholder="Search projects" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search projects" />
        </div>
        <Seg value={scope} onChange={setScope} options={[["all", "All"], ["mine", "Mine"], ["shared", "Shared with me"]]} label="Owner" />
        <Seg value={archived ? "archived" : "active"} onChange={(v) => setArchived(v === "archived")} options={[["active", "Active"], ["archived", "Archived"]]} label="Status" />
        <button className={clsx("btn-secondary btn-sm", favOnly && "!border-accent/50 !text-accent2")} onClick={() => setFavOnly(!favOnly)} aria-pressed={favOnly}>
          <Star className={clsx("h-3.5 w-3.5", favOnly && "fill-warn")} /> Favorites
        </button>
        <label className="ml-auto flex items-center gap-2 text-xs text-mute">
          Sort
          <select className="input !w-auto !py-1 text-xs" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="updated">Last modified</option>
            <option value="opened">Last opened</option>
            <option value="created">Newest</option>
            <option value="name">Name</option>
            <option value="size">Size</option>
          </select>
        </label>
      </div>
      {(meta.folders.length > 0 || meta.tags.length > 0) && (
        <div className="mb-5 flex flex-wrap items-center gap-1.5 text-xs">
          {meta.folders.length > 0 && <>
            <span className="text-mute">Folders:</span>
            <button className={clsx("chip", folder === null && "!border-accent/50 !bg-accent/10 !text-accent2")} onClick={() => setFolder(null)}>All</button>
            {meta.folders.map((f) => (
              <button key={f} className={clsx("chip", folder === f && "!border-accent/50 !bg-accent/10 !text-accent2")} onClick={() => setFolder(folder === f ? null : f)}><Folder className="h-3 w-3" /> {f}</button>
            ))}
          </>}
          {meta.tags.length > 0 && <>
            <span className="ml-2 text-mute">Tags:</span>
            {meta.tags.map((t) => (
              <button key={t} className={clsx("chip", tag === t && "!border-accent/50 !bg-accent/10 !text-accent2")} onClick={() => setTag(tag === t ? null : t)}>#{t}</button>
            ))}
          </>}
        </div>
      )}
      <ErrorBox message={error} />
      {!projects ? (
        <PageLoader />
      ) : projects.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title={archived ? "No archived projects" : q || folder || tag || favOnly || scope !== "all" ? "No matching projects" : "No projects yet"}
          text={archived ? undefined : "Start from a template, a blank project or a Git repository."}
          action={!archived && <button className="btn-primary" onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" /> New project</button>}
        />
      ) : (
        <div className="overflow-visible rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-bg2 text-left text-xs text-mute">
              <tr>
                <th className="w-8" />
                <th className="px-2 py-2.5 font-medium">Name</th>
                <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Language</th>
                <th className="hidden px-4 py-2.5 font-medium md:table-cell">Size</th>
                <th className="px-4 py-2.5 font-medium">{sort === "opened" ? "Last opened" : "Last modified"}</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => {
                const owner = (p.role || "owner") === "owner";
                return (
                  <tr key={p.id} className="border-b border-line last:border-0 hover:bg-card/60">
                    <td className="pl-3">
                      {owner ? (
                        <button className="icon-btn" aria-label={p.favorite ? `Unfavorite ${p.name}` : `Favorite ${p.name}`} aria-pressed={!!p.favorite}
                          onClick={() => act(() => patch(`/projects/${p.id}`, { favorite: !p.favorite }), p.favorite ? "Removed from favorites" : "Added to favorites")}>
                          <Star className={clsx("h-4 w-4", p.favorite ? "fill-warn text-warn" : "text-mute")} />
                        </button>
                      ) : <Users className="ml-2 h-4 w-4 text-mute" aria-label="Shared with you" />}
                    </td>
                    <td className="px-2 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link href={`/workspace/${p.id}`} className="font-medium hover:text-accent">{p.name}</Link>
                        {!owner && <span className="chip !py-0 text-[10px] capitalize">shared · {p.role}</span>}
                        {p.folder && <span className="chip !py-0 text-[10px]"><Folder className="h-3 w-3" /> {p.folder}</span>}
                        {(p.tags || []).map((t) => <span key={t} className="chip !py-0 text-[10px]">#{t}</span>)}
                      </div>
                      {p.description && <div className="line-clamp-1 text-xs text-mute">{p.description}</div>}
                    </td>
                    <td className="hidden px-4 py-3 sm:table-cell"><span className="chip">{LANGUAGE_LABEL[p.language] || p.language}</span></td>
                    <td className="hidden px-4 py-3 text-mute md:table-cell">{bytes(p.size_bytes)}</td>
                    <td className="px-4 py-3 text-mute">{sort === "opened" ? (p.last_opened_at ? timeAgo(p.last_opened_at) : "never") : timeAgo(p.updated_at)}</td>
                    <td className="relative px-2">
                      <button className="icon-btn" aria-label={`Actions for ${p.name}`} aria-haspopup="menu" aria-expanded={menu === p.id}
                        onClick={(e) => { e.stopPropagation(); setMenu(menu === p.id ? null : p.id); }}>
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                      {menu === p.id && (
                        <div className="card absolute right-2 top-10 z-20 w-52 p-1 shadow-xl" role="menu" onClick={(e) => e.stopPropagation()}>
                          {owner && <>
                            <button role="menuitem" className={item} onClick={async () => {
                              setMenu(null);
                              const name = await prompt({ title: "Rename project", label: "Name", initial: p.name });
                              if (name) act(() => patch(`/projects/${p.id}`, { name }), "Project renamed");
                            }}><Pencil className="h-4 w-4" /> Rename</button>
                            <button role="menuitem" className={item} onClick={async () => {
                              setMenu(null);
                              const description = await prompt({ title: "Edit description", label: "Description", initial: p.description });
                              if (description !== null) act(() => patch(`/projects/${p.id}`, { description }), "Description updated");
                            }}><Pencil className="h-4 w-4" /> Edit description</button>
                            <button role="menuitem" className={item} onClick={async () => {
                              setMenu(null);
                              const f = await prompt({ title: "Move to folder", label: `Folder name (empty for none)${meta.folders.length ? `. Existing: ${meta.folders.join(", ")}` : ""}`, initial: p.folder || "" });
                              if (f !== null) act(() => patch(`/projects/${p.id}`, { folder: f.trim() }), f.trim() ? `Moved to ${f.trim()}` : "Removed from folder");
                            }}><Folder className="h-4 w-4" /> Move to folder</button>
                            <button role="menuitem" className={item} onClick={async () => {
                              setMenu(null);
                              const t = await prompt({ title: "Tags", label: "Comma-separated tags (up to 12)", initial: (p.tags || []).join(", ") });
                              if (t !== null) act(() => patch(`/projects/${p.id}`, { tags: t.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 12) }), "Tags updated");
                            }}><Tag className="h-4 w-4" /> Edit tags</button>
                          </>}
                          <button role="menuitem" className={item} onClick={() => { setMenu(null); setShare(p); }}><Share2 className="h-4 w-4" /> {owner ? "Share…" : "Sharing…"}</button>
                          <button role="menuitem" className={item} onClick={() => act(async () => { const c = await post<Project>(`/projects/${p.id}/duplicate`); router.push(`/workspace/${c.id}`); }, "Project duplicated")}>
                            <Copy className="h-4 w-4" /> Duplicate
                          </button>
                          <a role="menuitem" href={`/api/projects/${p.id}/download`} className={item} onClick={() => setMenu(null)}><Download className="h-4 w-4" /> Download .zip</a>
                          {owner && <>
                            <button role="menuitem" className={item}
                              onClick={() => act(() => patch(`/projects/${p.id}`, { archived: !p.archived }), p.archived ? "Project restored" : "Project archived")}>
                              {p.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />} {p.archived ? "Unarchive" : "Archive"}
                            </button>
                            <button role="menuitem" className={clsx(item, "text-bad hover:bg-bad/10")} onClick={async () => {
                              setMenu(null);
                              if (await confirm({ title: "Delete project?", message: `“${p.name}” and all its files, history and deployments will be permanently deleted.`, confirmLabel: "Delete", danger: true }))
                                act(() => del(`/projects/${p.id}`), "Project deleted");
                            }}><Trash2 className="h-4 w-4" /> Delete</button>
                          </>}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <NewProjectDialog open={newOpen} onClose={() => setNewOpen(false)} />
      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} />
      <ShareDialog projectId={share?.id || null} projectName={share?.name || ""} open={!!share} onClose={() => setShare(null)} onLeft={load} />
    </div>
  );
}

function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, string][]; label: string }) {
  return (
    <div className="flex rounded-lg border border-line p-0.5 text-sm" role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} className={clsx("rounded-md px-3 py-1", value === v ? "bg-card2 text-ink" : "text-mute hover:text-ink")} onClick={() => onChange(v)} aria-pressed={value === v}>{l}</button>
      ))}
    </div>
  );
}

function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [branch, setBranch] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gh, setGh] = useState<{ configured: boolean; connected: boolean; login?: string | null } | null>(null);
  const [repos, setRepos] = useState<{ full_name: string; clone_url: string; private: boolean; default_branch: string; description?: string | null }[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    get<{ configured: boolean; connected: boolean; login?: string | null }>("/integrations/github/status").then((s) => {
      setGh(s);
      if (s.connected) get<{ repos: NonNullable<typeof repos> }>("/integrations/github/repos").then((r) => setRepos(r.repos)).catch(() => setRepos([]));
    }).catch(() => setGh(null));
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const p = await post<{ id: string }>("/projects/import/git", { url: url.trim(), branch: branch.trim() || null, name: name.trim() || null });
      router.push(`/workspace/${p.id}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Import a Git repository">
      <form onSubmit={submit} className="space-y-3">
        {gh?.connected && repos && repos.length > 0 && (
          <label className="block text-sm">
            <span className="mb-1 block text-mute">Your GitHub repositories{gh.login ? ` (@${gh.login})` : ""}</span>
            <select className="input" value={url} onChange={(e) => { const r = repos.find((x) => x.clone_url === e.target.value); setUrl(e.target.value); if (r) { setBranch(r.default_branch); setName(r.full_name.split("/")[1]); } }}>
              <option value="">Pick a repository…</option>
              {repos.map((r) => <option key={r.clone_url} value={r.clone_url}>{r.full_name}{r.private ? " (private)" : ""}</option>)}
            </select>
          </label>
        )}
        <label className="block text-sm">
          <span className="mb-1 block text-mute">Repository URL</span>
          <input className="input font-mono text-xs" placeholder="https://github.com/owner/repo.git" value={url} onChange={(e) => setUrl(e.target.value)} required />
        </label>
        <div className="flex gap-2">
          <label className="block flex-1 text-sm">
            <span className="mb-1 block text-mute">Branch (optional)</span>
            <input className="input" placeholder="main" value={branch} onChange={(e) => setBranch(e.target.value)} />
          </label>
          <label className="block flex-1 text-sm">
            <span className="mb-1 block text-mute">Project name (optional)</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        </div>
        <p className="text-xs text-mute">
          Public GitHub repositories work right away. {gh?.configured
            ? gh.connected ? "Private repositories use your connected GitHub account; the token stays on the server." : <>For private repositories, <Link className="text-accent2 underline" href="/settings#github">connect GitHub in Settings</Link>.</>
            : "Private repositories need the GitHub integration, which this server hasn't set up."}
          {" "}Imported code is treated as untrusted: it only ever runs inside the isolated sandbox.
        </p>
        <ErrorBox message={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy || !url.trim()}>{busy ? <Spinner className="h-4 w-4" /> : <GitBranch className="h-4 w-4" />} Import</button>
        </div>
      </form>
    </Modal>
  );
}
