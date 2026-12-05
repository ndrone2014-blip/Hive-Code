"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Code2, Plus } from "lucide-react";
import { get } from "@/lib/api";
import { LANGUAGE_LABEL, timeAgo } from "@/lib/format";
import type { Project } from "@/lib/types";
import { PageHeader } from "@/components/AppShell";
import { NewProjectDialog } from "@/components/NewProjectDialog";
import { EmptyState, HexIcon, PageLoader } from "@/components/ui";

export default function WorkspaceIndex() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [open, setOpen] = useState(false);
  const router = useRouter();
  useEffect(() => {
    get<Project[]>("/projects").then((p) => {
      setProjects(p);
      const last = typeof window !== "undefined" ? localStorage.getItem("hive:lastProject") : null;
      if (last && p.some((x) => x.id === last)) router.replace(`/workspace/${last}`);
    }).catch(() => setProjects([]));
  }, [router]);
  if (!projects) return <PageLoader />;
  return (
    <div>
      <PageHeader title="Workspace" subtitle="Pick a project to open the editor." actions={<button className="btn-primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> New project</button>} />
      {projects.length === 0 ? (
        <EmptyState icon={Code2} title="No projects yet" text="Create one to open the workspace." action={<button className="btn-primary" onClick={() => setOpen(true)}>Create project</button>} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <Link key={p.id} href={`/workspace/${p.id}`} className="card card-hover group flex items-center gap-3.5 p-4">
              <HexIcon icon={Code2} size={34} tone="neutral" className="group-hover:[&_svg]:text-accent" />
              <div className="min-w-0">
                <div className="truncate text-[14px] font-semibold">{p.name}</div>
                <div className="mt-0.5 text-[12.5px] text-mute">{LANGUAGE_LABEL[p.language] || p.language} · {timeAgo(p.updated_at)}</div>
              </div>
            </Link>
          ))}
        </div>
      )}
      <NewProjectDialog open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
