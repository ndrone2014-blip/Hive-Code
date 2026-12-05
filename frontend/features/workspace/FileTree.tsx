"use client";

import { useMemo, useState } from "react";
import clsx from "clsx";
import { ChevronDown, ChevronRight, File, FileCode2, FilePlus2, Folder, FolderOpen, FolderPlus, Pencil, Trash2 } from "lucide-react";
import type { ProjectFile } from "@/lib/types";

type Node = { name: string; path: string; isDir: boolean; children: Node[] };

function buildTree(files: ProjectFile[]): Node[] {
  const root: Node = { name: "", path: "", isDir: true, children: [] };
  const index = new Map<string, Node>([["", root]]);
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  const ensureDir = (path: string): Node => {
    if (index.has(path)) return index.get(path)!;
    const parentPath = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const parent = ensureDir(parentPath);
    const node: Node = { name: path.split("/").pop()!, path, isDir: true, children: [] };
    parent.children.push(node);
    index.set(path, node);
    return node;
  };
  for (const f of sorted) {
    if (f.is_dir) ensureDir(f.path);
    else {
      const parentPath = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "";
      ensureDir(parentPath).children.push({ name: f.path.split("/").pop()!, path: f.path, isDir: false, children: [] });
    }
  }
  const sort = (n: Node) => {
    n.children.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

const CODE_EXT = /\.(py|js|ts|tsx|jsx|html|css|json|java|cpp|c|cs|lua|sql|php|go|rs|rb|swift|md)$/i;

export function FileTree({
  files,
  active,
  dirty,
  onOpen,
  onCreate,
  onRename,
  onDelete,
}: {
  files: ProjectFile[];
  active: string | null;
  dirty: Set<string>;
  onOpen: (path: string) => void;
  onCreate: (dir: string, isDir: boolean) => void;
  onRename: (path: string) => void;
  onDelete: (path: string, isDir: boolean) => void;
}) {
  const tree = useMemo(() => buildTree(files), [files]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const render = (nodes: Node[], depth: number): React.ReactNode =>
    nodes.map((n) => {
      const open = !collapsed.has(n.path);
      return (
        <div key={n.path}>
          <div
            className={clsx(
              "group relative flex h-[26px] cursor-pointer items-center gap-1.5 rounded-[5px] pr-1 text-[13px] transition-colors duration-100",
              active === n.path ? "bg-card2 text-ink before:absolute before:inset-y-1 before:left-0 before:w-[2px] before:rounded-full before:bg-accent" : "text-mute hover:bg-card hover:text-ink",
            )}
            style={{ paddingLeft: 6 + depth * 12 }}
            role="treeitem"
            aria-expanded={n.isDir ? open : undefined}
            aria-selected={active === n.path}
            tabIndex={0}
            onClick={() => {
              if (n.isDir) setCollapsed((c) => { const x = new Set(c); if (x.has(n.path)) x.delete(n.path); else x.add(n.path); return x; });
              else onOpen(n.path);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.currentTarget as HTMLElement).click();
              if (e.key === "Delete") onDelete(n.path, n.isDir);
              if (e.key === "F2") onRename(n.path);
            }}
          >
            {n.isDir ? (
              <>
                {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
                {open ? <FolderOpen className="h-3.5 w-3.5 shrink-0 text-accent/80" strokeWidth={1.75} /> : <Folder className="h-3.5 w-3.5 shrink-0 text-accent/80" strokeWidth={1.75} />}
              </>
            ) : (
              <>
                <span className="w-3.5 shrink-0" />
                {CODE_EXT.test(n.name) ? <FileCode2 className="h-3.5 w-3.5 shrink-0 text-faint group-hover:text-mute" strokeWidth={1.75} /> : <File className="h-3.5 w-3.5 shrink-0 text-faint" strokeWidth={1.75} />}
              </>
            )}
            <span className="min-w-0 flex-1 truncate">{n.name}</span>
            {dirty.has(n.path) && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-label="unsaved changes" />}
            <span className="hidden shrink-0 gap-0.5 group-hover:flex">
              {n.isDir && (
                <>
                  <button className="icon-btn !h-5 !w-5" title="New file here" aria-label={`New file in ${n.name}`} onClick={(e) => { e.stopPropagation(); onCreate(n.path, false); }}><FilePlus2 className="h-3 w-3" /></button>
                  <button className="icon-btn !h-5 !w-5" title="New folder here" aria-label={`New folder in ${n.name}`} onClick={(e) => { e.stopPropagation(); onCreate(n.path, true); }}><FolderPlus className="h-3 w-3" /></button>
                </>
              )}
              <button className="icon-btn !h-5 !w-5" title="Rename (F2)" aria-label={`Rename ${n.name}`} onClick={(e) => { e.stopPropagation(); onRename(n.path); }}><Pencil className="h-3 w-3" /></button>
              <button className="icon-btn !h-5 !w-5" title="Delete" aria-label={`Delete ${n.name}`} onClick={(e) => { e.stopPropagation(); onDelete(n.path, n.isDir); }}><Trash2 className="h-3 w-3" /></button>
            </span>
          </div>
          {n.isDir && open && render(n.children, depth + 1)}
        </div>
      );
    });

  return (
    <div role="tree" aria-label="Project files" className="select-none">
      {tree.length === 0 ? <p className="px-3 py-2 text-xs text-mute">No files yet.</p> : render(tree, 0)}
    </div>
  );
}
