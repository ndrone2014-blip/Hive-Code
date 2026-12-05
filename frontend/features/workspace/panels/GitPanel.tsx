"use client";

import { useState } from "react";
import clsx from "clsx";
import {
  ArrowDownToLine, ArrowUpFromLine, Check, GitBranch, GitCommitHorizontal, GitMerge, Globe, Minus, Plus, RotateCcw, Undo2,
} from "lucide-react";
import { del, get, post, put } from "@/lib/api";
import type { GitCommit, GitFile, GitStatus, ProjectRole } from "@/lib/types";
import { useDialogs } from "@/components/ui";
import { Empty, Err, PanelHeader, Section, timeAgo, useLoad } from "./common";

const LETTER: Record<string, string> = { M: "M", A: "A", D: "D", R: "R", C: "C", U: "U", "?": "U" };

function fileBadge(f: GitFile) {
  if (f.conflicted) return <span className="text-bad" title="Conflict">!</span>;
  if (f.untracked) return <span className="text-ok" title="Untracked">U</span>;
  const c = f.staged ? f.index : f.worktree;
  return <span className={clsx(c === "D" ? "text-bad" : c === "A" ? "text-ok" : "text-warn")}>{LETTER[c] || c}</span>;
}

export function GitPanel({ projectId, role, onFilesChanged, onShowDiff, onShowCommit, refreshKey = 0 }: {
  projectId: string;
  refreshKey?: number;
  role: ProjectRole;
  onFilesChanged: () => void;
  onShowDiff: (path: string, staged: boolean) => void;
  onShowCommit: (sha: string) => void;
}) {
  const { toast, confirm, prompt } = useDialogs();
  const base = `/projects/${projectId}/git`;
  const st = useLoad(() => get<GitStatus>(`${base}/status`), [projectId, refreshKey]);
  const log = useLoad(() => (st.data?.initialized ? get<{ commits: GitCommit[] }>(`${base}/log?limit=40`) : Promise.resolve({ commits: [] })), [projectId, st.data?.initialized, st.data?.branch, st.data?.has_commits]);
  const branches = useLoad(() => (st.data?.has_commits ? get<{ current: string; local: { name: string }[]; remote: { name: string }[] }>(`${base}/branches`) : Promise.resolve(null)), [projectId, st.data?.branch, st.data?.has_commits]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const canEdit = role !== "viewer";
  const isOwner = role === "owner";

  async function act<T>(label: string, fn: () => Promise<T>, changesFiles = false): Promise<T | undefined> {
    setBusy(label);
    try {
      const r = await fn();
      await st.reload();
      log.reload();
      branches.reload();
      if (changesFiles) onFilesChanged();
      return r;
    } catch (e) {
      toast((e as Error).message, "bad");
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  const s = st.data;
  if (st.loading && !s) return <div className="flex h-full flex-col"><PanelHeader title="Source control" /><Empty>Loading…</Empty></div>;
  if (s && s.available === false) return <div className="flex h-full flex-col"><PanelHeader title="Source control" /><Empty>Git is not installed on this server.</Empty></div>;

  if (s && !s.initialized) {
    return (
      <div className="flex h-full flex-col">
        <PanelHeader title="Source control" />
        <div className="space-y-3 p-3 text-xs text-mute">
          <p>This project isn&apos;t a Git repository yet. Git keeps a full history of commits you can branch, merge, compare and push to GitHub.</p>
          <button className="btn-primary btn-sm w-full" disabled={!canEdit || !!busy} onClick={() => act("init", () => post(`${base}/init`))}>
            <GitBranch className="h-3.5 w-3.5" /> Initialize repository
          </button>
          <p>Already on GitHub? Import a repository from the Projects page.</p>
        </div>
      </div>
    );
  }

  const files = s?.files || [];
  const staged = files.filter((f) => f.staged);
  const changes = files.filter((f) => !f.staged && !f.conflicted);
  const conflicts = files.filter((f) => f.conflicted);

  const row = (f: GitFile, isStaged: boolean) => (
    <li key={(isStaged ? "s:" : "c:") + f.path} className="group flex items-center gap-1 rounded px-1 py-0.5 hover:bg-card2">
      <button className="min-w-0 flex-1 truncate text-left font-mono text-[11.5px]" title={`Show changes in ${f.path}`} onClick={() => onShowDiff(f.path, isStaged)}>
        {f.path}
      </button>
      {canEdit && !isStaged && !f.untracked && !f.conflicted && (
        <button className="icon-btn !h-5 !w-5 opacity-0 group-hover:opacity-100" title="Discard changes" aria-label={`Discard changes in ${f.path}`}
          onClick={async () => { if (await confirm({ title: "Discard changes?", message: `Your changes to ${f.path} will be replaced by the last commit. A snapshot is saved first.`, confirmLabel: "Discard", danger: true })) act("discard", () => post(`${base}/discard`, { paths: [f.path] }), true); }}>
          <Undo2 className="h-3 w-3" />
        </button>
      )}
      {canEdit && (
        <button className="icon-btn !h-5 !w-5 opacity-0 group-hover:opacity-100" title={isStaged ? "Unstage" : "Stage"} aria-label={`${isStaged ? "Unstage" : "Stage"} ${f.path}`}
          onClick={() => act("stage", () => post(`${base}/${isStaged ? "unstage" : "stage"}`, { paths: [f.path] }))}>
          {isStaged ? <Minus className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
        </button>
      )}
      <span className="w-3 text-center font-mono text-[11px]">{fileBadge(f)}</span>
    </li>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Source control" onRefresh={() => { st.reload(); log.reload(); }} loading={st.loading}>
        {isOwner && s?.remote_url && (
          <>
            <button className="icon-btn" title="Pull from GitHub" aria-label="Pull" disabled={!!busy} onClick={async () => {
              if (await confirm({ title: "Pull from the remote?", message: `This downloads commits from ${s.remote_url} and merges them into ${s.branch}. Your files may change; a snapshot is saved first.`, confirmLabel: "Pull" }))
                act("pull", () => post<{ conflicts: string[] }>(`${base}/pull`, { confirm: true }), true).then((r) => r && toast(r.conflicts?.length ? `Pulled with ${r.conflicts.length} conflict(s) to resolve` : "Pulled ✓"));
            }}><ArrowDownToLine className="h-3.5 w-3.5" /></button>
            <button className="icon-btn" title="Push to GitHub" aria-label="Push" disabled={!!busy || !s.has_commits} onClick={async () => {
              if (await confirm({ title: `Push ${s.branch} to the remote?`, message: `This publishes your commits on ${s.branch} to ${s.remote_url}.`, confirmLabel: "Push" }))
                act("push", () => post(`${base}/push`, { confirm: true })).then((r) => r && toast("Pushed ✓"));
            }}><ArrowUpFromLine className="h-3.5 w-3.5" /></button>
          </>
        )}
      </PanelHeader>
      <Err message={st.error} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex items-center gap-1.5 border-b border-line/70 px-2 py-1.5 text-xs">
          <GitBranch className="h-3.5 w-3.5 text-accent" />
          <select className="min-w-0 flex-1 truncate rounded bg-transparent text-xs outline-none" aria-label="Branch" value={s?.branch || ""} disabled={!canEdit || !s?.has_commits || !!busy}
            onChange={(e) => act("checkout", () => post(`${base}/checkout`, { branch: e.target.value }), true)}>
            {(branches.data?.local || [{ name: s?.branch || "main" }]).map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
            {(branches.data?.remote || []).filter((r) => !branches.data?.local.some((l) => r.name.endsWith("/" + l.name))).map((b) => <option key={b.name} value={b.name.replace(/^origin\//, "")}>{b.name}</option>)}
          </select>
          {(s?.ahead || 0) > 0 && <span className="chip" title="Commits not pushed yet">↑{s?.ahead}</span>}
          {(s?.behind || 0) > 0 && <span className="chip" title="Commits on the remote you don't have">↓{s?.behind}</span>}
          {canEdit && s?.has_commits && (
            <>
              <button className="icon-btn !h-6 !w-6" title="New branch" aria-label="New branch" onClick={async () => {
                const name = await prompt({ title: "New branch", label: "Branch name", placeholder: "feature/login" });
                if (name) act("branch", () => post(`${base}/branches`, { name }), true);
              }}><Plus className="h-3.5 w-3.5" /></button>
              <button className="icon-btn !h-6 !w-6" title="Merge a branch into this one" aria-label="Merge branch" onClick={async () => {
                const others = (branches.data?.local || []).map((b) => b.name).filter((n) => n !== s?.branch);
                const name = await prompt({ title: `Merge into ${s?.branch}`, label: `Branch to merge (${others.join(", ") || "no other branches"})`, initial: others[0] || "" });
                if (name) {
                  const r = await act("merge", () => post<{ merged: boolean; conflicts: string[] }>(`${base}/merge`, { branch: name }), true);
                  if (r) toast(r.merged ? `Merged ${name} ✓` : `${r.conflicts.length} file(s) have conflicts. Fix the <<<<<<< markers, stage them and commit.`, r.merged ? "ok" : "info");
                }
              }}><GitMerge className="h-3.5 w-3.5" /></button>
            </>
          )}
        </div>

        {s?.merging && (
          <div className="m-2 rounded-md border border-warn/40 bg-warn/10 p-2 text-xs">
            <p className="font-medium text-warn">Merge in progress</p>
            <p className="mt-1 text-mute">Resolve each conflicted file (remove the &lt;&lt;&lt;&lt;&lt;&lt;&lt;, =======, &gt;&gt;&gt;&gt;&gt;&gt;&gt; markers), stage it, then commit.</p>
            {canEdit && <button className="btn-ghost btn-sm mt-1 !px-1" onClick={() => act("abort", () => post(`${base}/merge/abort`), true)}><RotateCcw className="h-3 w-3" /> Abort merge</button>}
          </div>
        )}

        {canEdit && (
          <div className="border-b border-line/70 p-2">
            <textarea className="input min-h-[52px] resize-y text-xs" placeholder={s?.merging ? "Merge commit message (optional)" : `Message (commit on ${s?.branch || "main"})`} value={message} onChange={(e) => setMessage(e.target.value)} aria-label="Commit message"
              onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit(); }} />
            <div className="mt-1.5 flex gap-1">
              <button className="btn-primary btn-sm flex-1" disabled={!!busy || (!message.trim() && !s?.merging) || (!staged.length && !s?.merging)}
                onClick={async () => { const r = await act("commit", () => post(`${base}/commit`, { message })); if (r) { setMessage(""); toast("Committed ✓"); } }}>
                <Check className="h-3.5 w-3.5" /> Commit{staged.length ? ` ${staged.length}` : ""}
              </button>
              <button className="btn-secondary btn-sm" disabled={!!busy || !message.trim() || !files.length} title="Stage everything and commit"
                onClick={async () => { const r = await act("commit", () => post(`${base}/commit`, { message, all: true })); if (r) { setMessage(""); toast("Committed all changes ✓"); } }}>
                Commit all
              </button>
            </div>
          </div>
        )}

        {conflicts.length > 0 && (
          <Section title={`Merge conflicts (${conflicts.length})`}>
            <ul>{conflicts.map((f) => row(f, false))}</ul>
          </Section>
        )}
        <Section title={`Staged (${staged.length})`} right={canEdit && staged.length ? <button className="text-[11px] text-mute hover:text-ink" onClick={() => act("unstage", () => post(`${base}/unstage`, { all: true }))}>Unstage all</button> : null}>
          {staged.length ? <ul>{staged.map((f) => row(f, true))}</ul> : <p className="px-1 text-[11px] text-mute">Nothing staged.</p>}
        </Section>
        <Section title={`Changes (${changes.length})`} right={canEdit && changes.length ? <button className="text-[11px] text-mute hover:text-ink" onClick={() => act("stage", () => post(`${base}/stage`, { all: true }))}>Stage all</button> : null}>
          {changes.length ? <ul>{changes.map((f) => row(f, false))}</ul> : <p className="px-1 text-[11px] text-mute">Working tree clean.</p>}
        </Section>

        <Section title="History">
          {log.data?.commits.length ? (
            <ul className="space-y-0.5">
              {log.data.commits.map((c) => (
                <li key={c.sha} className="group flex items-start gap-1.5 rounded px-1 py-1 hover:bg-card2">
                  <GitCommitHorizontal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mute" />
                  <button className="min-w-0 flex-1 text-left" onClick={() => onShowCommit(c.sha)} title="Show this commit">
                    <div className="truncate text-xs">{c.subject}</div>
                    <div className="text-[10.5px] text-mute">{c.short} · {c.author} · {timeAgo(c.date)}{c.parents.length > 1 ? " · merge" : ""}</div>
                  </button>
                  {canEdit && (
                    <button className="icon-btn !h-5 !w-5 opacity-0 group-hover:opacity-100" title="Revert this commit (creates a new commit that undoes it)" aria-label={`Revert ${c.short}`}
                      onClick={async () => { if (await confirm({ title: `Revert ${c.short}?`, message: `A new commit will undo “${c.subject}”. A snapshot is saved first.`, confirmLabel: "Revert" })) act("revert", () => post(`${base}/revert`, { sha: c.sha }), true); }}>
                      <Undo2 className="h-3 w-3" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="px-1 text-[11px] text-mute">No commits yet.</p>}
        </Section>

        <Section title="Remote">
          <div className="flex items-center gap-1.5 text-[11px]">
            <Globe className="h-3.5 w-3.5 shrink-0 text-mute" />
            <span className="min-w-0 flex-1 truncate font-mono" title={s?.remote_url || ""}>{s?.remote_url || "No remote"}</span>
            {isOwner && (
              <button className="text-mute hover:text-ink" onClick={async () => {
                const url = await prompt({ title: "GitHub remote", label: "Repository URL (https://github.com/owner/repo)", initial: s?.remote_url || "", placeholder: "https://github.com/you/my-project" });
                if (url) act("remote", () => put(`${base}/remote`, { url }));
              }}>{s?.remote_url ? "Change" : "Add"}</button>
            )}
            {isOwner && s?.remote_url && (
              <button className="text-mute hover:text-bad" onClick={() => act("remote", () => put(`${base}/remote`, { url: "" }))}>Remove</button>
            )}
          </div>
          {isOwner && <p className="mt-1 text-[10.5px] text-mute">Push and pull use your connected GitHub account (Settings → GitHub). The token stays on the server.</p>}
        </Section>
        {canEdit && branches.data && branches.data.local.length > 1 && (
          <Section title="Branches">
            <ul>
              {branches.data.local.filter((b) => b.name !== s?.branch).map((b) => (
                <li key={b.name} className="group flex items-center gap-1 px-1 py-0.5 text-xs">
                  <GitBranch className="h-3 w-3 text-mute" /> <span className="flex-1 truncate">{b.name}</span>
                  <button className="text-[11px] text-mute opacity-0 hover:text-bad group-hover:opacity-100" onClick={async () => {
                    if (await confirm({ title: `Delete branch ${b.name}?`, message: "Unmerged commits on it will be lost.", confirmLabel: "Delete", danger: true }))
                      act("delete", () => del(`${base}/branches/${encodeURIComponent(b.name)}?force=true`));
                  }}>Delete</button>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
      {busy && <div className="border-t border-line px-2 py-1 text-[11px] text-mute">git {busy}…</div>}
    </div>
  );
}
