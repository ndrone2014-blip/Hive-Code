"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Archive, ArchiveRestore, Download, FolderKanban, MoreHorizontal, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { del, get, patch } from "@/lib/api";
import { bytes, LANGUAGE_LABEL, timeAgo } from "@/lib/format";
import type { Project } from "@/lib/types";
import { PageHeader } from "@/components/AppShell";
import { NewProjectDialog } from "@/components/NewProjectDialog";
import { EmptyState, ErrorBox, PageLoader, useDialogs } from "@/components/ui";

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [archived, setArchived] = useState(false);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const { confirm, prompt, toast } = useDialogs();

  const load = useCallback(() => {
    const params = new URLSearchParams({ archived: String(archived) });
    if (q) params.set("q", q);
    get<Project[]>(`/projects?${params}`).then(setProjects).catch((e) => setError(e.message));
  }, [archived, q]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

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

  return (
    <div>
      <PageHeader
        title="My Projects"
        subtitle="Create, organise and open your projects."
        actions={<button className="btn-primary" onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" /> New project</button>}
      />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-mute" />
          <input className="input pl-9" placeholder="Search projects" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search projects" />
        </div>
        <div className="flex rounded-lg border border-line p-0.5 text-sm">
          <button className={`rounded-md px-3 py-1 ${!archived ? "bg-card2 text-ink" : "text-mute"}`} onClick={() => setArchived(false)}>Active</button>
          <button className={`rounded-md px-3 py-1 ${archived ? "bg-card2 text-ink" : "text-mute"}`} onClick={() => setArchived(true)}>Archived</button>
        </div>
      </div>
      <ErrorBox message={error} />
      {!projects ? (
        <PageLoader />
      ) : projects.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title={archived ? "No archived projects" : q ? "No matching projects" : "No projects yet"}
          text={archived ? undefined : "Start from a template or a blank project."}
          action={!archived && <button className="btn-primary" onClick={() => setNewOpen(true)}><Plus className="h-4 w-4" /> New project</button>}
        />
      ) : (
        <div className="overflow-visible rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-bg2 text-left text-xs text-mute">
              <tr>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Language</th>
                <th className="hidden px-4 py-2.5 font-medium md:table-cell">Size</th>
                <th className="px-4 py-2.5 font-medium">Last modified</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id} className="border-b border-line last:border-0 hover:bg-card/60">
                  <td className="px-4 py-3">
                    <Link href={`/workspace/${p.id}`} className="font-medium hover:text-accent">{p.name}</Link>
                    {p.description && <div className="line-clamp-1 text-xs text-mute">{p.description}</div>}
                  </td>
                  <td className="hidden px-4 py-3 sm:table-cell"><span className="chip">{LANGUAGE_LABEL[p.language] || p.language}</span></td>
                  <td className="hidden px-4 py-3 text-mute md:table-cell">{bytes(p.size_bytes)}</td>
                  <td className="px-4 py-3 text-mute">{timeAgo(p.updated_at)}</td>
                  <td className="relative px-2">
                    <button className="icon-btn" aria-label={`Actions for ${p.name}`} onClick={() => setMenu(menu === p.id ? null : p.id)}>
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                    {menu === p.id && (
                      <div className="card absolute right-2 top-10 z-20 w-48 p-1 shadow-xl" role="menu">
                        <button role="menuitem" className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-card2"
                          onClick={async () => {
                            const name = await prompt({ title: "Rename project", label: "Name", initial: p.name });
                            if (name) act(() => patch(`/projects/${p.id}`, { name }), "Project renamed");
                          }}>
                          <Pencil className="h-4 w-4" /> Rename
                        </button>
                        <button role="menuitem" className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-card2"
                          onClick={async () => {
                            const description = await prompt({ title: "Edit description", label: "Description", initial: p.description });
                            if (description !== null) act(() => patch(`/projects/${p.id}`, { description }), "Description updated");
                          }}>
                          <Pencil className="h-4 w-4" /> Edit description
                        </button>
                        <a role="menuitem" href={`/api/projects/${p.id}/download`} className="flex w-full items-center gap-2 rounded px-3 py-2 text-sm hover:bg-card2" onClick={() => setMenu(null)}>
                          <Download className="h-4 w-4" /> Download .zip
                        </a>
                        <button role="menuitem" className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-card2"
                          onClick={() => act(() => patch(`/projects/${p.id}`, { archived: !p.archived }), p.archived ? "Project restored" : "Project archived")}>
                          {p.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />} {p.archived ? "Unarchive" : "Archive"}
                        </button>
                        <button role="menuitem" className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm text-bad hover:bg-bad/10"
                          onClick={async () => {
                            setMenu(null);
                            if (await confirm({ title: "Delete project?", message: `“${p.name}” and all its files will be permanently deleted.`, confirmLabel: "Delete", danger: true }))
                              act(() => del(`/projects/${p.id}`), "Project deleted");
                          }}>
                          <Trash2 className="h-4 w-4" /> Delete
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <NewProjectDialog open={newOpen} onClose={() => setNewOpen(false)} />
    </div>
  );
}
