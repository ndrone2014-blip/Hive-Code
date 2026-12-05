"use client";

import { useEffect, useState } from "react";
import { FileCode2, LayoutTemplate } from "lucide-react";
import { get } from "@/lib/api";
import { LANGUAGE_LABEL } from "@/lib/format";
import type { Template } from "@/lib/types";
import { PageHeader } from "@/components/AppShell";
import { NewProjectDialog } from "@/components/NewProjectDialog";
import { PageLoader } from "@/components/ui";

export default function TemplatesPage() {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [pick, setPick] = useState<string | undefined>();
  useEffect(() => {
    get<Template[]>("/templates").then(setTemplates).catch(() => setTemplates([]));
  }, []);
  if (!templates) return <PageLoader />;
  return (
    <div>
      <PageHeader title="Templates" subtitle="Start a new project with working code you can run straight away." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {templates.map((t) => (
          <div key={t.id} className="card flex flex-col p-5">
            <div className="flex items-center justify-between">
              <LayoutTemplate className="h-5 w-5 text-accent" />
              <span className="chip">{LANGUAGE_LABEL[t.language] || t.language}</span>
            </div>
            <h2 className="mt-3 font-medium">{t.title}</h2>
            <p className="mt-1 flex-1 text-sm text-mute">{t.description}</p>
            <ul className="mt-3 space-y-1 font-mono text-[11px] text-mute">
              {t.files.map((f) => <li key={f} className="flex items-center gap-1.5"><FileCode2 className="h-3 w-3" /> {f}</li>)}
            </ul>
            <button className="btn-secondary mt-4" onClick={() => setPick(t.id)}>Use template</button>
          </div>
        ))}
      </div>
      <NewProjectDialog open={!!pick} onClose={() => setPick(undefined)} initialTemplate={pick} />
    </div>
  );
}
